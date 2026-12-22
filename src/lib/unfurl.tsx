import { ImageResponse } from "next/og";
import { CARD } from "./card";

/** A drawn card as the png a link preview wants. The card is shapes only, so there is no font to load and nothing to fetch. */
export function unfurl(svg: string, { changes = false } = {}): ImageResponse {
  return new ImageResponse(
    (
      // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- this is a renderer's img, not a page's
      <img src={`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`} width={CARD.width} height={CARD.height} />
    ),
    // left to itself it tells everybody it passes through to keep it for a year
    { ...CARD, ...(changes ? { headers: { "cache-control": "public, max-age=0, must-revalidate" } } : {}) },
  );
}
