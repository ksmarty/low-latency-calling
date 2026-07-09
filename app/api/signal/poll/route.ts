import { NextResponse } from "next/server"
import { redis, mailboxKey } from "@/lib/redis"

export const dynamic = "force-dynamic"

// Drain all pending signaling messages for this device.
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const deviceId = searchParams.get("deviceId")
  if (!deviceId) {
    return NextResponse.json({ error: "deviceId required" }, { status: 400 })
  }

  const key = mailboxKey(deviceId)
  // Pop up to 20 messages at once to keep signaling snappy.
  const raw = (await redis.lpop(key, 20)) as string[] | null

  const messages = (raw ?? [])
    .map((m) => {
      // Upstash may already deserialize JSON; guard both cases.
      if (typeof m === "object") return m
      try {
        return JSON.parse(m)
      } catch {
        return null
      }
    })
    .filter(Boolean)

  return NextResponse.json({ messages })
}
