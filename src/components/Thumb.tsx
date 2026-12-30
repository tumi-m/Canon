"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";

/** The grey stand-in youtube serves for a video with no thumbnail is this wide; a real one is 480. */
const STAND_IN = 120;

/**
 * A photograph that admits when it is missing.
 *
 * The artwork is hotlinked from YouTube's CDN, which is out of our control: a
 * video can be deleted, made private, or region-blocked. The endpoint then
 * answers with an error, or with a tiny grey picture of nothing and a
 * straight face. Until a real one has arrived this keeps out of the way, and
 * the figure printed underneath, which was always there, is what is seen.
 */
export default function Thumb({
  src,
  className,
  absentClass,
}: {
  src: string;
  /* css-module lookups are `string | undefined` under noUncheckedIndexedAccess */
  className?: string | undefined;
  absentClass: string | undefined;
}) {
  // null: nobody has looked yet. without javascript nobody will, and the browser shows what it gets
  const [here, setHere] = useState<boolean | null>(null);
  const image = useRef<HTMLImageElement>(null);
  const look = () => setHere((image.current?.naturalWidth ?? 0) > STAND_IN);

  // it may have come, or failed to, before there was any javascript here to be told
  useEffect(look, []);

  return (
    <span className={`${className ?? ""} ${here === false ? (absentClass ?? "") : ""}`}>
      <span>
        <Image
          ref={image}
          src={src}
          alt=""
          width={480}
          height={360}
          /*
            `unoptimized` on purpose: the optimiser fetches server-side and
            YouTube's CDN answers that with a 403, which would break every
            thumbnail in production. This renders a plain <img>, so the browser
            hotlinks the CDN directly — what the endpoint is public for. hqdefault
            is already 480x360; there is nothing to resize.
          */
          unoptimized
          loading="lazy"
          onLoad={look}
          onError={() => setHere(false)}
        />
      </span>
    </span>
  );
}
