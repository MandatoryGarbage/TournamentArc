import { authEnvFromProcess } from "@/server/auth/config";
import { getAuth } from "@/server/auth/instance";
import { handleSignOut } from "@/server/auth/routes";

// POST /sign-out, from a form: <form method="post" action={SIGN_OUT_PATH}>. Optional returnTo field.
export function POST(request: Request): Promise<Response> {
  return handleSignOut(getAuth(), authEnvFromProcess(), request);
}
