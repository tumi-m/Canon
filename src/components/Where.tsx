import { creditFor, offersFor, regionName, type Offer } from "@/lib/availability";
import type { Region, Work } from "@/lib/schema";
import styles from "./Where.module.css";

const Out = ({ href, children }: { href: string; children: React.ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer">
    {children}
  </a>
);

/** What somewhere is called in the middle of a sentence. */
const within = (region: Region) => (region === "us" ? "the united states" : regionName(region));

/** "a", "a or b", "a, b or c" */
function either(offers: readonly Offer[]) {
  return offers.map((offer, i) => (
    <span key={offer.provider.id}>
      {i === 0 ? "" : i === offers.length - 1 ? " or " : ", "}
      <Out href={offer.watchUrl}>{offer.provider.name}</Out>
    </span>
  ));
}

/**
 * Where to watch it, said as a sentence.
 *
 * Three different things can be true and each is said differently: we do not
 * know (so here is the piece itself), it is not streaming in that place, or
 * it is, here and here. Where the answer came from rides along with it, on
 * every piece that shows one and on none that does not.
 */
export default function Where({ work, region, className }: { work: Work; region: Region; className?: string | undefined }) {
  const offers = offersFor(work, region);
  const credit = creditFor(offers);
  const streaming = offers?.filter((o) => o.provider.kind !== "rent") ?? [];
  const rented = offers?.find((o) => o.provider.kind === "rent");
  // a video on youtube is on youtube wherever you are; only what came out of the table is about a place
  const place = credit ? `, in ${within(region)}` : "";

  return (
    <p data-part="where" className={`${styles.where} ${className ?? ""}`}>
      {offers === null ? (
        <Out href={work.url}>find it</Out>
      ) : offers.length === 0 ? (
        <>
          not streaming in {within(region)}. <Out href={work.url}>find it</Out>
        </>
      ) : (
        <>
          {streaming.length ? <>watch it on {either(streaming)}</> : null}
          {rented ? (
            <>
              {streaming.length ? ", or " : null}
              <Out href={rented.watchUrl}>rent it</Out>
            </>
          ) : null}
          {place}
        </>
      )}
      {/* plan §6: the credit belongs on the item, not in a footer */}
      {credit ? (
        <>
          {" "}
          <span data-part="credit" className={styles.credit}>
            {credit}
          </span>
        </>
      ) : null}
    </p>
  );
}
