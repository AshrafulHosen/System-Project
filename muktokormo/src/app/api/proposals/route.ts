import { marketplaceMutation, writeProposal } from "@/lib/marketplace/server";

export async function POST(request: Request) {
  const context = await marketplaceMutation(request);
  return context.response ?? writeProposal(context.userId, context.input, null);
}
