import { useState } from "react";
import { useNavigate } from "react-router";
import { ApiError, call, words } from "@/api/client";
import { useServer } from "@/app/server";
import { Field, Form } from "@/components/ui/field";
import { FormNotice } from "@/components/ui/form-notice";
import { PasswordInput } from "@/components/ui/password-input";
import { Card, Submit } from "./Card";
import type { Changed } from "./Login";
import { useToken } from "./token";

/** `/reset#<token>`: whoever lost their password chooses a new one with the link of an admin. */
export default function Reset() {
  const navigate = useNavigate(), token = useToken("/reset"), { minPassword } = useServer();
  const [password, setPassword] = useState(""), [wrong, setWrong] = useState<string>(), [failure, setFailure] = useState<string>();
  const [ended, setEnded] = useState<string>(), [sending, setSending] = useState(false);

  const change = async () => {
    const short = minPassword && [...password].length < minPassword ? `Use at least ${minPassword} characters.` : undefined;
    setWrong(short);
    setFailure(undefined);
    if (short) return false;
    setSending(true);
    try {
      const { handle } = await call("auth.reset_password", { token, password });
      navigate("/login", { replace: true, state: { changed: handle } satisfies Changed });
      return true;
    } catch (error) {
      setSending(false);
      if (error instanceof ApiError && (error.code === "gone" || error.code === "not_found")) setEnded(token);
      else if (error instanceof ApiError && error.field === "password") setWrong(error.message);
      else setFailure(words(error));
      return false;
    }
  };

  if (!token || ended === token) return <Card title="This link has ended" text="Ask an admin for a new one." />;
  return (
    <Card title="Choose a new password">
      <Form key={token} onSubmit={change} className="flex flex-col gap-4">
        {failure && <FormNotice kind="error">{failure}</FormNotice>}
        <Field label="New password" hint={minPassword && `At least ${minPassword} characters.`} error={wrong}>
          <PasswordInput size="lg" autoFocus autoComplete="new-password" value={password} onValueChange={setPassword} />
        </Field>
        <Submit loading={sending}>Change password</Submit>
      </Form>
    </Card>
  );
}
