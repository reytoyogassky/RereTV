import type { NextRequest } from "next/server";
import { getInternalChannel } from "@/lib/channels";
import { prepareSource } from "@/lib/dash";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(request: NextRequest): Promise<Response> {
  const channelId = request.nextUrl.searchParams.get("c") ?? "";
  const index = Number(request.nextUrl.searchParams.get("s") ?? "0");

  if (!channelId || !Number.isInteger(index) || index < 0) {
    return Response.json({ error: "Permintaan tidak valid." }, { status: 400 });
  }

  const channel = await getInternalChannel(channelId);
  const source = channel?.sources[index];

  if (!source) {
    return Response.json({ error: "Sumber stream tidak ditemukan." }, { status: 404 });
  }

  const payload = await prepareSource(source);
  return Response.json(payload, {
    headers: { "cache-control": "no-store" },
  });
}
