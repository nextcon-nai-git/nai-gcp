import { NextResponse } from "next/server";
import { publicTenders } from "@/services/public-tenders";

export async function GET() {
  return NextResponse.json(await publicTenders());
}
