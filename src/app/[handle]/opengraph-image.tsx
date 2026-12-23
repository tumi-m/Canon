import { getCanon } from "@/lib/canon";
import { canonCard, CARD } from "@/lib/card";
import { accountCanon } from "@/lib/profiles";
import { unfurl } from "@/lib/unfurl";

/**
 * The card a canon unfurls as when somebody sends the link.
 *
 * Canon travels by being sent — to family, to the people you invite — so the
 * card is the shelf itself, with the name of whose it is over it.
 */

export const alt = "somebody's canon: a shelf of the content that made them, each piece as thick as it is long";
export const size = { ...CARD };
export const contentType = "image/png";

/* Drawn every time it is asked for. One that was kept would go on showing an
   empty shelf that has since been filled, or strangers a shelf that has since
   been closed. */
export const dynamic = "force-dynamic";

export default async function Image({ params }: { params: Promise<{ handle: string }> }) {
  const { handle } = await params;
  /* An account's card has its name on it, and what anybody may see of its shelf.
     A database that cannot be reached still gets a card — the address, over an
     empty shelf — rather than a broken preview. */
  const canon =
    getCanon(handle) ??
    (await accountCanon(handle, { asVisitor: false }).catch((error: unknown) => {
      console.error(`no sharing card details for /${handle}:`, error);
      return null;
    }));
  return unfurl(canonCard(canon ?? { handle: handle.slice(0, 20), displayName: "", entries: [] }), { changes: true });
}
