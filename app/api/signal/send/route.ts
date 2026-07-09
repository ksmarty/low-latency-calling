import { NextResponse } from "next/server"
import { redis, mailboxKey, MAILBOX_TTL_SECONDS } from "@/lib/redis"

export const dynamic = "force-dynamic"

// Push a signaling message into the target device's mailbox.
export async function POST(request: Request) {
  const { to, message } = await request.json()
  if (!to || !message) {
    return NextResponse.json({ error: "to and message required" }, { status: 400 })
  }

  const key = mailboxKey(to)
  await redis.rpush(key, JSON.stringify(message))
  await redis.expire(key, MAILBOX_TTL_SECONDS)

  return NextResponse.json({ ok: true })
}
