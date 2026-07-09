import { CallScreen } from "@/components/call-screen"
import { RegisterServiceWorker } from "@/components/register-sw"

export default function Page() {
  return (
    <>
      <RegisterServiceWorker />
      <CallScreen />
    </>
  )
}
