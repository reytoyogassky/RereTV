import { getChannels } from "@/lib/channels";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const force = new URL(request.url).searchParams.get("refresh") === "1";

  try {
    const payload = await getChannels(force);
    return Response.json(payload, {
      headers: { "cache-control": "no-store" },
    });
  } catch {
    return Response.json(
      { error: "Gagal memuat playlist. Coba lagi beberapa saat." },
      { status: 502, headers: { "cache-control": "no-store" } },
    );
  }
}
