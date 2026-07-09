import { Redis } from "@upstash/redis"

export const redis = new Redis({
  url: process.env.KV_REST_API_URL,
  token: process.env.KV_REST_API_TOKEN,
})

// Everyone shares one fixed room.
export const ROOM = "main"

// A device is considered present if it has sent a heartbeat within this window.
export const PRESENCE_TTL_SECONDS = 15

// Signaling messages are short-lived; if a device stops polling they expire fast.
export const MAILBOX_TTL_SECONDS = 60

export const presenceKey = () => `presence:${ROOM}`
export const mailboxKey = (deviceId: string) => `mailbox:${ROOM}:${deviceId}`
