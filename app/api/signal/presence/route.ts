import { NextResponse } from "next/server"
import { redis, presenceKey, PRESENCE_TTL_SECONDS, ROOM } from "@/lib/redis"

export const dynamic = "force-dynamic"

const namesKey = () => `names:${ROOM}`

// Heartbeat: mark this device present and return the other device (if any).
// Presence is a sorted set of deviceIds scored by last-seen timestamp, so we
// never rely on SCAN. Names live in a separate hash to avoid Upstash's
// automatic JSON (de)serialization of sorted-set members.
export async function POST(request: Request) {
  const { deviceId, name } = await request.json()
  if (!deviceId) {
    return NextResponse.json({ error: "deviceId required" }, { status: 400 })
  }

  const now = Date.now()
  const cutoff = now - PRESENCE_TTL_SECONDS * 1000
  const key = presenceKey()

  // Refresh our presence + name, then prune expired peers.
  await redis.zadd(key, { score: now, member: deviceId })
  await redis.hset(namesKey(), { [deviceId]: name ?? "iPhone" })
  await redis.zremrangebyscore(key, 0, cutoff)
  await redis.expire(key, PRESENCE_TTL_SECONDS * 2)
  await redis.expire(namesKey(), PRESENCE_TTL_SECONDS * 2)

  // Active peers = everyone seen since the cutoff, excluding ourselves.
  const activeIds = (await redis.zrange(key, cutoff, "+inf", { byScore: true })) as string[]
  const otherIds = activeIds.filter((id) => id !== deviceId)

  const names =
    otherIds.length > 0
      ? ((await redis.hmget(namesKey(), ...otherIds)) as Record<string, string> | null)
      : null

  const peers = otherIds.map((id) => ({
    id,
    name: (names && names[id]) || "iPhone",
  }))

  return NextResponse.json({ peers })
}
