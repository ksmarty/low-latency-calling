"use client"

import { useCall } from "@/hooks/use-call"
import { Phone, PhoneOff, Mic, MicOff, ShieldCheck, Radio, Pencil, Check, AlertTriangle } from "lucide-react"
import { useState } from "react"

function formatDuration(total: number) {
  const m = Math.floor(total / 60)
    .toString()
    .padStart(2, "0")
  const s = (total % 60).toString().padStart(2, "0")
  return `${m}:${s}`
}

function StatusLine({
  status,
  peerName,
  seconds,
}: {
  status: string
  peerName: string
  seconds: number
}) {
  switch (status) {
    case "calling":
      return <p className="text-muted-foreground">Calling {peerName}…</p>
    case "incoming":
      return <p className="text-call">Incoming call</p>
    case "connecting":
      return <p className="text-muted-foreground">Connecting…</p>
    case "connected":
      return <p className="text-call font-medium tabular-nums">{formatDuration(seconds)}</p>
    case "ended":
      return <p className="text-muted-foreground">Call ended</p>
    default:
      return <p className="text-muted-foreground">Ready</p>
  }
}

export function CallScreen() {
  const call = useCall()
  const [editingName, setEditingName] = useState(false)
  const [draftName, setDraftName] = useState(call.name)

  const {
    status,
    peer,
    muted,
    connectionType,
    hasTurn,
    error,
    callSeconds,
    remoteAudioRef,
  } = call

  const peerName = peer?.name ?? "the other iPhone"
  const inCall = status === "connected" || status === "connecting" || status === "calling"

  const initials = peerName
    .split(" ")
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase()

  return (
    <main className="flex min-h-[100dvh] flex-col items-center justify-between bg-background px-6 py-10">
      {/* Hidden audio sink for the remote stream */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* Header: your identity */}
      <header className="flex w-full max-w-sm items-center justify-between">
        <div className="flex items-center gap-2">
          <span
            className={`h-2.5 w-2.5 rounded-full ${peer ? "bg-call" : "bg-muted-foreground/40"}`}
            aria-hidden
          />
          <span className="text-sm text-muted-foreground">
            {peer ? "Other iPhone online" : "Waiting for other iPhone…"}
          </span>
        </div>

        {editingName ? (
          <div className="flex items-center gap-1">
            <input
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              className="w-24 rounded-md border border-border bg-input/40 px-2 py-1 text-sm outline-none focus:ring-2 focus:ring-ring"
              aria-label="Your device name"
              autoFocus
            />
            <button
              onClick={() => {
                call.updateName(draftName.trim() || "iPhone")
                setEditingName(false)
              }}
              className="rounded-md p-1.5 text-call hover:bg-accent"
              aria-label="Save name"
            >
              <Check className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <button
            onClick={() => {
              setDraftName(call.name)
              setEditingName(true)
            }}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-accent"
          >
            {call.name}
            <Pencil className="h-3.5 w-3.5" />
          </button>
        )}
      </header>

      {/* Center: peer avatar + status */}
      <section className="flex flex-col items-center gap-6 text-center">
        <div className="relative">
          {(status === "calling" || status === "incoming") && (
            <span className="absolute inset-0 animate-ping rounded-full bg-call/30" aria-hidden />
          )}
          <div className="relative flex h-32 w-32 items-center justify-center rounded-full bg-secondary text-4xl font-semibold text-secondary-foreground">
            {initials}
          </div>
        </div>

        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-balance">{peerName}</h1>
          <StatusLine status={status} peerName={peerName} seconds={callSeconds} />
        </div>

        {status === "connected" && (
          <div className="flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1 text-xs text-secondary-foreground">
            {connectionType === "relay" ? (
              <>
                <Radio className="h-3.5 w-3.5" />
                Relayed (TURN)
              </>
            ) : connectionType === "direct" ? (
              <>
                <ShieldCheck className="h-3.5 w-3.5 text-call" />
                Direct P2P
              </>
            ) : (
              <>Establishing route…</>
            )}
          </div>
        )}

        {error && <p className="text-sm text-destructive">{error}</p>}
      </section>

      {/* Controls */}
      <footer className="flex w-full max-w-sm flex-col items-center gap-6">
        {status === "incoming" ? (
          <div className="flex w-full items-center justify-around">
            <ControlButton
              label="Decline"
              onClick={call.declineCall}
              variant="destructive"
              icon={<PhoneOff className="h-7 w-7" />}
            />
            <ControlButton
              label="Accept"
              onClick={call.acceptCall}
              variant="call"
              icon={<Phone className="h-7 w-7" />}
            />
          </div>
        ) : inCall ? (
          <div className="flex w-full items-center justify-around">
            <ControlButton
              label={muted ? "Unmute" : "Mute"}
              onClick={call.toggleMute}
              variant="secondary"
              icon={muted ? <MicOff className="h-6 w-6" /> : <Mic className="h-6 w-6" />}
            />
            <ControlButton
              label="End"
              onClick={call.hangUp}
              variant="destructive"
              icon={<PhoneOff className="h-7 w-7" />}
            />
          </div>
        ) : (
          <ControlButton
            label={peer ? "Call" : "No device online"}
            onClick={call.startCall}
            variant="call"
            disabled={!peer}
            icon={<Phone className="h-7 w-7" />}
          />
        )}

        {hasTurn === false && (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive text-pretty">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>
              No relay configured. Calls work on the same Wi-Fi, but hotspot and cellular need a TURN
              relay. Add one in project settings to enable calls anywhere.
            </span>
          </div>
        )}

        <p className="text-center text-xs text-muted-foreground text-balance">
          Both iPhones share one room. Audio connects directly when possible, or via a nearby relay
          on cellular.
        </p>
      </footer>
    </main>
  )
}

function ControlButton({
  label,
  onClick,
  icon,
  variant,
  disabled,
}: {
  label: string
  onClick: () => void
  icon: React.ReactNode
  variant: "call" | "destructive" | "secondary"
  disabled?: boolean
}) {
  const colors =
    variant === "call"
      ? "bg-call text-call-foreground"
      : variant === "destructive"
        ? "bg-destructive text-white"
        : "bg-secondary text-secondary-foreground"

  return (
    <div className="flex flex-col items-center gap-2">
      <button
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        className={`flex h-16 w-16 items-center justify-center rounded-full ${colors} shadow-sm transition-transform active:scale-95 disabled:opacity-40 disabled:active:scale-100`}
      >
        {icon}
      </button>
      <span className="text-xs text-muted-foreground">{label}</span>
    </div>
  )
}
