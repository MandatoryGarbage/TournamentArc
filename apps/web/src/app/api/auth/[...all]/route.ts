import { getAuth } from "@/server/auth/instance";

// Better Auth's own endpoints, including the Discord callback (/api/auth/callback/discord).
const handler = (request: Request) => getAuth().handler(request);

export { handler as GET, handler as POST };
