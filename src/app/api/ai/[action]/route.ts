import { answer } from "@/server/ai";

export async function POST(request: Request, { params }: { params: Promise<{ action: string }> }) {
  return answer(request, (await params).action);
}
