import { CARD, siteCard } from "@/lib/card";
import { LINE, shown } from "@/lib/front";
import { unfurl } from "@/lib/unfurl";

/** The card the site unfurls as, on every page that has not one of its own: the first screen of the front page. */

export const alt = "canon. the content that made you: a shelf of films, videos and records, each as thick as it is long";
export const size = { ...CARD };
export const contentType = "image/png";

export default function Image() {
  return unfurl(siteCard(LINE.join(" "), shown().entries));
}
