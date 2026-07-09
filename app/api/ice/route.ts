import { NextResponse } from "next/server"

export const dynamic = "force-dynamic"

type IceResponse = { iceServers: RTCIceServer[]; hasTurn: boolean }

function hasTurnServer(servers: RTCIceServer[]) {
  return servers.some((s) => {
    const urls = Array.isArray(s.urls) ? s.urls : [s.urls]
    return urls.some((u) => u.startsWith("turn:") || u.startsWith("turns:"))
  })
}

/**
 * Returns the ICE server list for RTCPeerConnection.
 *
 * On the same LAN or a lenient NAT, STUN is enough for a direct P2P connection.
 * On a hotspot / cellular (carrier-grade, symmetric NAT) a TURN relay is
 * REQUIRED or the connection will never establish. We support two ways to
 * configure TURN, in priority order:
 *
 * 1. Metered (recommended, lowest latency): set METERED_DOMAIN + METERED_API_KEY.
 *    Metered returns short-lived credentials for a relay in the region closest
 *    to the caller ("relay close to origin"), which is exactly what we want.
 *
 * 2. A fixed/self-hosted TURN server: set TURN_URL + TURN_USERNAME + TURN_CREDENTIAL.
 */
export async function GET() {
  // 1. Metered — geo-routed relay + ephemeral credentials.
  const meteredDomain = process.env.METERED_DOMAIN
  const meteredApiKey = process.env.METERED_API_KEY
  if (meteredDomain && meteredApiKey) {
    try {
      const host = meteredDomain.replace(/^https?:\/\//, "").replace(/\/$/, "")
      const res = await fetch(
        `https://${host}/api/v1/turn/credentials?apiKey=${encodeURIComponent(meteredApiKey)}`,
        { cache: "no-store" },
      )
      if (res.ok) {
        const iceServers = (await res.json()) as RTCIceServer[]
        if (Array.isArray(iceServers) && iceServers.length > 0) {
          const payload: IceResponse = { iceServers, hasTurn: hasTurnServer(iceServers) }
          return NextResponse.json(payload)
        }
      }
    } catch {
      // fall through to manual / STUN
    }
  }

  // 2. Manual / self-hosted TURN, always with STUN as the direct-path option.
  const iceServers: RTCIceServer[] = [
    { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
  ]

  const turnUrl = process.env.TURN_URL
  const turnUsername = process.env.TURN_USERNAME
  const turnCredential = process.env.TURN_CREDENTIAL

  if (turnUrl && turnUsername && turnCredential) {
    iceServers.push({
      urls: turnUrl
        .split(",")
        .map((u) => u.trim())
        .filter(Boolean),
      username: turnUsername,
      credential: turnCredential,
    })
  }

  const payload: IceResponse = { iceServers, hasTurn: hasTurnServer(iceServers) }
  return NextResponse.json(payload)
}
