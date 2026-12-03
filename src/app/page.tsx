import TvClient from "@/components/TvClient";
import { getChannels } from "@/lib/channels";
import type { ChannelsPayload } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function Page() {
  let data: ChannelsPayload | null = null;
  let error = "";

  try {
    data = await getChannels();
  } catch {
    error = "Gagal mengambil playlist dari server. Periksa koneksi lalu coba lagi.";
  }

  return <TvClient initialData={data} initialError={error} />;
}
