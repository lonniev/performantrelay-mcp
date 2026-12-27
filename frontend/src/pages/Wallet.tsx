/** Tollbooth credits for this operator: what relay usage is bought with. */

import { useTour, Wallet } from "@tollbooth-dpyc/web/react";
import { useT } from "../i18n/index.ts";

export default function WalletPage() {
  const t = useT();
  useTour("wallet");
  return (
    <div className="page grid gap-3">
      <section className="card grid gap-2 p-5">
        <h1 className="text-2xl font-semibold">{t("wallet.title")}</h1>
        <p className="text-sm leading-relaxed">{t("wallet.says")}</p>
      </section>
      <Wallet />
    </div>
  );
}
