"use client"

import { useCallback, useEffect, useRef, useState } from "react"

export type CallStatus =
  | "idle" // no peer / nothing happening
  | "calling" // we are ringing the other device
  | "incoming" // the other device is ringing us
  | "connecting" // negotiating / establishing media
  | "connected" // audio flowing
  | "ended" // just finished a call

export type Peer = { id: string; name: string }

type Signal =
  | { type: "offer"; from: string; sdp: RTCSessionDescriptionInit }
  | { type: "answer"; from: string; sdp: RTCSessionDescriptionInit }
  | { type: "candidate"; from: string; candidate: RTCIceCandidateInit }
  | { type: "hangup"; from: string }
  | { type: "decline"; from: string }

function randomId() {
  return Math.random().toString(36).slice(2, 10)
}

function loadDeviceId() {
  if (typeof window === "undefined") return randomId()
  const KEY = "call.deviceId"
  let id = localStorage.getItem(KEY)
  if (!id) {
    id = randomId()
    localStorage.setItem(KEY, id)
  }
  return id
}

function loadName() {
  if (typeof window === "undefined") return "iPhone"
  return localStorage.getItem("call.name") || "iPhone"
}

function loadLowLatencyAudio() {
  if (typeof window === "undefined") return false
  return localStorage.getItem("call.lowLatencyAudio") === "true"
}

function formatMicError(e: unknown): string {
  if (!(e instanceof Error)) return "Could not access microphone"
  if (e.name === "NotAllowedError" || e.name === "PermissionDeniedError") {
    return "Microphone permission denied. On macOS, go to System Settings > Privacy & Security > Microphone and allow this browser."
  }
  if (e.name === "NotFoundError") return "No microphone found. Connect a microphone and try again."
  if (e.name === "NotReadableError") return "Microphone is in use by another app."
  return e.message || "Could not access microphone"
}

export type LatencyStats = {
  rtt: number | null
  jitter: number | null
  packetsLost: number
  bytesReceived: number
}

export function useCall() {
  const [deviceId] = useState(loadDeviceId)
  const [name, setName] = useState(loadName)
  const [peer, setPeer] = useState<Peer | null>(null)
  const [status, setStatus] = useState<CallStatus>("idle")
  const [muted, setMuted] = useState(false)
  const [connectionType, setConnectionType] = useState<"direct" | "relay" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [callSeconds, setCallSeconds] = useState(0)
  // null = unknown (not fetched yet), false = no relay configured (hotspot/cellular will fail)
  const [hasTurn, setHasTurn] = useState<boolean | null>(null)
  const [debugMode, setDebugMode] = useState(false)
  const [latencyStats, setLatencyStats] = useState<LatencyStats>({
    rtt: null,
    jitter: null,
    packetsLost: 0,
    bytesReceived: 0,
  })
  const [lowLatencyAudio, setLowLatencyAudio] = useState(loadLowLatencyAudio)

  const pcRef = useRef<RTCPeerConnection | null>(null)
  const localStreamRef = useRef<MediaStream | null>(null)
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null)
  const iceServersRef = useRef<RTCIceServer[] | null>(null)
  const hasTurnRef = useRef(false)
  const connectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Candidates that arrive before the peer connection / remote description is ready.
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([])
  const incomingOfferRef = useRef<{ from: string; sdp: RTCSessionDescriptionInit } | null>(null)
  const peerRef = useRef<Peer | null>(null)
  const statusRef = useRef<CallStatus>("idle")
  const debugIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => {
    peerRef.current = peer
  }, [peer])
  useEffect(() => {
    statusRef.current = status
  }, [status])

  const send = useCallback(
    async (to: string, message: Signal) => {
      await fetch("/api/signal/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to, message: { ...message, from: deviceId } }),
      }).catch(() => {})
    },
    [deviceId],
  )

  const getIceServers = useCallback(async () => {
    if (iceServersRef.current) return iceServersRef.current
    try {
      const res = await fetch("/api/ice")
      const data = await res.json()
      iceServersRef.current = data.iceServers as RTCIceServer[]
      hasTurnRef.current = Boolean(data.hasTurn)
      setHasTurn(Boolean(data.hasTurn))
    } catch {
      iceServersRef.current = [{ urls: "stun:stun.l.google.com:19302" }]
      hasTurnRef.current = false
      setHasTurn(false)
    }
    return iceServersRef.current
  }, [])

  const cleanup = useCallback((next: CallStatus) => {
    if (connectTimerRef.current) {
      clearTimeout(connectTimerRef.current)
      connectTimerRef.current = null
    }
    if (debugIntervalRef.current) {
      clearInterval(debugIntervalRef.current)
      debugIntervalRef.current = null
    }
    pcRef.current?.getSenders().forEach((s) => {
      s.track?.stop()
      s.replaceTrack(null)
    })
    pcRef.current?.close()
    pcRef.current = null
    // Keep the local mic stream alive between calls to avoid re-prompting
    // for microphone permission on iOS Safari (permissions reset after track.stop()).
    pendingCandidatesRef.current = []
    incomingOfferRef.current = null
    if (remoteAudioRef.current) remoteAudioRef.current.srcObject = null
    setConnectionType(null)
    setMuted(false)
    setLatencyStats({ rtt: null, jitter: null, packetsLost: 0, bytesReceived: 0 })
    setStatus(next)
  }, [])

  const toggleDebug = useCallback(() => setDebugMode((d) => !d), [])

  const toggleLowLatencyAudio = useCallback(() => {
    setLowLatencyAudio((prev) => {
      const next = !prev
      if (typeof window !== "undefined") {
        localStorage.setItem("call.lowLatencyAudio", String(next))
      }
      return next
    })
  }, [])

  // Detect whether the negotiated path is direct (host/srflx) or via TURN relay.
  const detectConnectionType = useCallback(async () => {
    const pc = pcRef.current
    if (!pc) return
    try {
      const stats = await pc.getStats()
      let selectedPairId: string | null = null
      stats.forEach((report) => {
        if (report.type === "transport" && report.selectedCandidatePairId) {
          selectedPairId = report.selectedCandidatePairId
        }
      })
      stats.forEach((report) => {
        if (
          report.type === "candidate-pair" &&
          (report.id === selectedPairId || (report.selected && !selectedPairId))
        ) {
          const localId = report.localCandidateId
          stats.forEach((c) => {
            if (c.id === localId && c.type === "local-candidate") {
              setConnectionType(c.candidateType === "relay" ? "relay" : "direct")
            }
          })
        }
      })
    } catch {
      // stats not critical
    }
  }, [])

  const createPeerConnection = useCallback(
    async (remoteId: string) => {
      const iceServers = await getIceServers()
      const pc = new RTCPeerConnection({
        iceServers,
        iceCandidatePoolSize: 0,
      })
      pcRef.current = pc

      // Fail fast with a useful message if the connection never establishes.
      // The usual cause on a hotspot / cellular is a missing or unreachable TURN relay.
      if (connectTimerRef.current) clearTimeout(connectTimerRef.current)
      connectTimerRef.current = setTimeout(() => {
        if (statusRef.current !== "connected") {
          setError(
            hasTurnRef.current
              ? "Couldn't connect. The relay may be unreachable on this network — try again."
              : "Couldn't connect on this network. Hotspot and cellular require a TURN relay — add one in settings.",
          )
          cleanup("idle")
        }
      }, 12000)

      // Reuse existing mic stream if tracks are still live (avoids re-prompting on iOS).
      let stream = localStreamRef.current
      if (!stream || stream.getTracks().some((t) => t.readyState === "ended")) {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: !lowLatencyAudio,
            noiseSuppression: !lowLatencyAudio,
            autoGainControl: !lowLatencyAudio,
          },
          video: false,
        })
        localStreamRef.current = stream
      }
      stream.getTracks().forEach((track) => pc.addTrack(track, stream!))

      pc.ontrack = (event) => {
        if (remoteAudioRef.current) {
          remoteAudioRef.current.srcObject = event.streams[0]
          remoteAudioRef.current.play().catch(() => {})
        }
      }

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          send(remoteId, {
            type: "candidate",
            from: deviceId,
            candidate: event.candidate.toJSON(),
          })
        }
      }

      pc.onconnectionstatechange = () => {
        const state = pc.connectionState
        if (state === "connected") {
          if (connectTimerRef.current) {
            clearTimeout(connectTimerRef.current)
            connectTimerRef.current = null
          }
          setStatus("connected")
          detectConnectionType()
        } else if (state === "failed") {
          // Hard failure: ICE could not find a working path (needs a relay on strict NAT).
          setError(
            hasTurnRef.current
              ? "Connection failed on this network — try again."
              : "Connection failed. Hotspot and cellular require a TURN relay — add one in settings.",
          )
          cleanup("ended")
        } else if (state === "closed") {
          if (statusRef.current === "connected" || statusRef.current === "connecting") {
            cleanup("ended")
          }
        }
        // "disconnected" is often transient on mobile networks; let ICE try to
        // recover rather than tearing the call down immediately.
      }

      return pc
    },
    [getIceServers, send, deviceId, detectConnectionType, cleanup, lowLatencyAudio],
  )

  const flushCandidates = useCallback(async () => {
    const pc = pcRef.current
    if (!pc || !pc.remoteDescription) return
    const pending = pendingCandidatesRef.current
    pendingCandidatesRef.current = []
    for (const c of pending) {
      await pc.addIceCandidate(c).catch(() => {})
    }
  }, [])

  // --- Actions -------------------------------------------------------------

  const startCall = useCallback(async () => {
    const target = peerRef.current
    if (!target) return
    setError(null)
    try {
      setStatus("calling")
      const pc = await createPeerConnection(target.id)
      const offer = await pc.createOffer({ offerToReceiveAudio: true })
      await pc.setLocalDescription(offer)
      await send(target.id, { type: "offer", from: deviceId, sdp: offer })
    } catch (e) {
      setError(formatMicError(e))
      cleanup("idle")
    }
  }, [createPeerConnection, send, deviceId, cleanup])

  const acceptCall = useCallback(async () => {
    const incoming = incomingOfferRef.current
    if (!incoming) return
    setError(null)
    try {
      setStatus("connecting")
      const pc = await createPeerConnection(incoming.from)
      await pc.setRemoteDescription(incoming.sdp)
      await flushCandidates()
      const answer = await pc.createAnswer()
      await pc.setLocalDescription(answer)
      await send(incoming.from, { type: "answer", from: deviceId, sdp: answer })
      incomingOfferRef.current = null
    } catch (e) {
      setError(formatMicError(e))
      cleanup("idle")
    }
  }, [createPeerConnection, flushCandidates, send, deviceId, cleanup])

  const declineCall = useCallback(async () => {
    const incoming = incomingOfferRef.current
    if (incoming) await send(incoming.from, { type: "decline", from: deviceId })
    cleanup("idle")
  }, [send, deviceId, cleanup])

  const hangUp = useCallback(async () => {
    const target = peerRef.current
    if (target) await send(target.id, { type: "hangup", from: deviceId })
    cleanup("ended")
  }, [send, deviceId, cleanup])

  const toggleMute = useCallback(() => {
    const stream = localStreamRef.current
    if (!stream) return
    const enabled = stream.getAudioTracks().some((t) => t.enabled)
    stream.getAudioTracks().forEach((t) => (t.enabled = !enabled))
    setMuted(enabled)
  }, [])

  const updateName = useCallback((next: string) => {
    setName(next)
    if (typeof window !== "undefined") localStorage.setItem("call.name", next)
  }, [])

  // --- Incoming signal handling -------------------------------------------

  const handleSignal = useCallback(
    async (msg: Signal) => {
      switch (msg.type) {
        case "offer": {
          // Ignore a new offer while already busy on a call.
          if (statusRef.current === "connected" || statusRef.current === "connecting") return
          incomingOfferRef.current = { from: msg.from, sdp: msg.sdp }
          setStatus("incoming")
          break
        }
        case "answer": {
          const pc = pcRef.current
          if (pc && !pc.currentRemoteDescription) {
            setStatus("connecting")
            await pc.setRemoteDescription(msg.sdp)
            await flushCandidates()
          }
          break
        }
        case "candidate": {
          const pc = pcRef.current
          if (pc && pc.remoteDescription) {
            await pc.addIceCandidate(msg.candidate).catch(() => {})
          } else {
            pendingCandidatesRef.current.push(msg.candidate)
          }
          break
        }
        case "hangup": {
          if (statusRef.current !== "idle") cleanup("ended")
          break
        }
        case "decline": {
          if (statusRef.current === "calling") {
            setError("Call declined")
            cleanup("idle")
          }
          break
        }
      }
    },
    [flushCandidates, cleanup],
  )

  // --- Presence heartbeat + signal polling --------------------------------

  useEffect(() => {
    let active = true

    const heartbeat = async () => {
      try {
        const res = await fetch("/api/signal/presence", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ deviceId, name }),
        })
        const data = await res.json()
        if (!active) return
        const nextPeer: Peer | null = data.peers?.[0] ?? null
        setPeer(nextPeer)
      } catch {
        // network hiccup; keep last known peer
      }
    }

    const poll = async () => {
      try {
        const res = await fetch(`/api/signal/poll?deviceId=${deviceId}`)
        const data = await res.json()
        if (!active) return
        for (const msg of data.messages ?? []) {
          await handleSignal(msg as Signal)
        }
      } catch {
        // ignore
      }
    }

    heartbeat()
    poll()
    const hbInterval = setInterval(heartbeat, 5000)
    const pollInterval = setInterval(poll, 500)

    return () => {
      active = false
      clearInterval(hbInterval)
      clearInterval(pollInterval)
    }
  }, [deviceId, name, handleSignal])

  // Prefetch ICE config so the UI can warn about a missing relay before a call.
  useEffect(() => {
    getIceServers()
  }, [getIceServers])

  // Stop the mic stream when the user actually leaves the page.
  useEffect(() => {
    const handleUnload = () => {
      localStreamRef.current?.getTracks().forEach((t) => t.stop())
      localStreamRef.current = null
    }
    window.addEventListener("beforeunload", handleUnload)
    return () => {
      window.removeEventListener("beforeunload", handleUnload)
      // Also stop on unmount (component teardown).
      localStreamRef.current?.getTracks().forEach((t) => t.stop())
      localStreamRef.current = null
    }
  }, [])

  // Call duration timer.
  useEffect(() => {
    if (status !== "connected") {
      setCallSeconds(0)
      return
    }
    const t = setInterval(() => setCallSeconds((s) => s + 1), 1000)
    return () => clearInterval(t)
  }, [status])

  // Debug latency polling — extracts RTT, jitter, and packet loss from getStats().
  useEffect(() => {
    if (debugIntervalRef.current) {
      clearInterval(debugIntervalRef.current)
      debugIntervalRef.current = null
    }
    if (!debugMode || status !== "connected") return

    const pollStats = async () => {
      const pc = pcRef.current
      if (!pc) return
      try {
        const stats = await pc.getStats()
        let selectedPairId: string | null = null
        stats.forEach((report) => {
          if (report.type === "transport" && report.selectedCandidatePairId) {
            selectedPairId = report.selectedCandidatePairId
          }
        })
        stats.forEach((report) => {
          if (
            report.type === "candidate-pair" &&
            (report.id === selectedPairId || (report.selected && !selectedPairId))
          ) {
            setLatencyStats((prev) => ({
              ...prev,
              rtt: report.currentRoundTripTime != null ? Math.round(report.currentRoundTripTime * 1000) : null,
            }))
          }
        })
        stats.forEach((report) => {
          if (report.type === "inbound-rtp" && report.kind === "audio") {
            setLatencyStats((prev) => ({
              ...prev,
              jitter: report.jitter != null ? Math.round(report.jitter * 1000 * 10) / 10 : null,
              packetsLost: report.packetsLost ?? 0,
              bytesReceived: report.bytesReceived ?? 0,
            }))
          }
        })
      } catch {
        // stats not critical
      }
    }

    pollStats()
    debugIntervalRef.current = setInterval(pollStats, 1500)
    return () => {
      if (debugIntervalRef.current) {
        clearInterval(debugIntervalRef.current)
        debugIntervalRef.current = null
      }
    }
  }, [debugMode, status])

  // Reset "ended" back to idle after a moment.
  useEffect(() => {
    if (status !== "ended") return
    const t = setTimeout(() => setStatus("idle"), 1500)
    return () => clearTimeout(t)
  }, [status])

  return {
    deviceId,
    name,
    updateName,
    peer,
    status,
    muted,
    connectionType,
    hasTurn,
    error,
    callSeconds,
    remoteAudioRef,
    debugMode,
    latencyStats,
    toggleDebug,
    lowLatencyAudio,
    toggleLowLatencyAudio,
    startCall,
    acceptCall,
    declineCall,
    hangUp,
    toggleMute,
  }
}
