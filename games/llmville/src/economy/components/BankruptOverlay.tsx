/** @jsxImportSource @jgengine/core/ui/jsx */
import { api } from "@llmville/backend/src/api";
import { useMutation } from "@jgengine/cloudflare/react";
import { useCallback, useState } from "@jgengine/core/ui/jsx";

import { useAuth } from "../../auth";
import { showActionErrorFromException } from "../../runtime/actionFeedback";
import { BankruptScreen } from "./BankruptScreen";

export function BankruptOverlay() {
  const { profile } = useAuth();
  const clearBankruptcy = useMutation(api.user.clearBankruptcy);
  const [isDismissing, setIsDismissing] = useState(false);

  const dismiss = useCallback(async () => {
    setIsDismissing(true);
    try {
      await clearBankruptcy({});
    } catch (error) {
      showActionErrorFromException(error);
    } finally {
      setIsDismissing(false);
    }
  }, [clearBankruptcy]);

  if (profile?.bankruptAt === undefined) return null;

  return <BankruptScreen isDismissing={isDismissing} onDismiss={() => void dismiss()} />;
}
