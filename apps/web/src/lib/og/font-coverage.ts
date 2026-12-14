// What the fonts bundled for the link-preview card can draw (src/server/og/fonts): Noto Sans for
// Latin, Latin Extended, Vietnamese, Cyrillic and Greek, and the kana and the most common kanji of
// Noto Sans JP. A character outside them would come out as an empty box, so the card swaps it for
// "?" before drawing (see `renderable`).
//
// The ranges are the `unicode-range` of the bundled files, from the @fontsource/noto-sans and
// @fontsource/noto-sans-jp packages, merged. To add a script, add its font files and regenerate.

const RANGES =
  "0-2cc,2ce-2d7,2da,2dc-301,303-304,308-309,323,329,370-377,37a-37f,384-38a,38c,38e-3a1,3a3-52f,1c80-1c8a,1d00-1dbf,1e00-1eff,2000-206f,20a0-20c0,2113,2116,2122,2191-2193,2212,2215,25a0,2605-2606,266a,2c60-2c7f,2de0-2dff,3000-3002,3005,300c-3011,301c,3041-308f,3091-3093,3099-309a,309d-309e,30a1-30ed,30ef-30f0,30f2-30f4,30f6,30fb-30fe,4e00,4e07,4e09-4e0b,4e0d,4e16,4e26,4e2d,4e3b,4e45,4e57,4e86,4e88,4e8b-4e8c,4e95,4ea4,4eac,4eba,4eca-4ecb,4ed5-4ed6,4ed8,4ee3-4ee5,4ef6,4efb,4f01,4f11,4f1a,4f1d,4f4d-4f50,4f53,4f55,4f5c,4f7f,4f8b,4f9b,4fa1,4fbf,4fc2,4fdd,4fe1,4fee,500b,5024,5065,5099,50ac,50cf,512a,5143,5148-5149,5150,5165,5168,516c,5171,5177-5178,5185-5186,518d,5199,51e6,51fa,5206-5207,521d,5224-5225,5229,5236,524d,5272,529b,52a0,52b9,52d5,52d9,52dd,52df,5316-5317,533a-533b,5341,5343,534a,5357-5358,5370,539f,53bb,53c2,53cb,53cd-53ce,53d6-53d7,53e3-53e4,53ef-53f0,53f7,5404,5408,540c-540d,5411,542b,544a,5468,5473,548c,54c1,54e1,5546,554f,55b6,5668,56db,56de,56e3,56f2-56f3,56fd,5712,571f,5728,5730,578b,57ce,57df,57fa,5831,5834,5883,5897,58eb,58f0,58f2,5909,590f,5916,591a,591c,5927,5929-592b,5948,5973,597d,59cb,5a5a,5b50,5b57-5b58,5b66,5b85,5b89,5b8c,5b9a,5b9f,5ba2,5ba4,5bae,5bb3,5bb6,5bb9,5bbf,5bc4,5bcc,5bfe,5c02,5c0f,5c11,5c45,5c4a-5c4b,5c55,5c5e,5c65,5c71,5ca1,5cf6,5d0e,5ddd,5de5,5dee,5e02-5e03,5e0c,5e2b,5e2f-5e30,5e38,5e73-5e74,5e83,5e97,5e9c,5ea6-5ea7,5eab,5eb7,5f0f,5f15,5f35,5f37,5f53,5f62,5f71,5f79,5f7c,5f85,5f8c,5f97,5fc3,5fc5,5fdc,5ff5,601d,6025,6027,60aa,60c5,60f3,610f,611b,611f,614b,6210,6226,6238,623b,6240,624b,6255,6271,627f-6280,6295,629c,629e,62bc,6301,6307,63a1-63a2,63a5,63b2,63d0,63db,63f4,643a,64ae,652f,6539,653e,6559,6570,6574,6587,6599,65ad,65b0,65b9,65bd,65c5,65cf,65e5,65e9,660e,661f-6620,6625,662d,6642,666e,66dc,66f4,66f8,66ff-6700,6708-6709,670d,671b,671d,671f,6728,672a-672c,6750-6751,6761,6765,6771,677e-677f,679a,679c,67fb,6821,682a,6839,683c,6848,68ee,691c,696d,6975,697d,6982,69cb,69d8,6a29-6a2a,6a4b,6a5f,6b21,6b32,6b4c,6b62-6b63,6b69,6b73-6b74,6b8b,6bb5,6bce,6bd4,6c17,6c34,6c42,6c7a,6ca2,6cbb,6cc1,6cd5,6ce8,6d0b,6d3b,6d41,6d77,6d88,6df1,6e08,6e29,6e80,6e96,6f14,6fc0,706b,70b9,7121,7136,713c,7248,7269,7279,72b6,72ec,7389,738b,73fe,7406,74b0,751f,7523,7528,7530-7531,7533,7537,753a-753b,754c,756a,7570,767a-767b,767d,7684,7686,76ee,76f4,76f8,770c,771f,7740,77e5,77f3,7814,78ba,793a,793e,795e,7981,798f,79c1,79cb,79d1,79fb,7a0b,7a0e,7a2e,7a3f,7a76,7a7a,7a81,7acb,7b11,7b2c,7b49,7ba1,7bc0,7c21,7c73,7cfb,7d04,7d0d,7d1a,7d20,7d22,7d30,7d39,7d42,7d44,7d4c,7d50,7d61,7d75-7d76,7d9a,7dcf,7dd2,7dda,7de8,7f6e,7f8e,7fd2,8003,8005,805e,8077,80b2,80fd,81ea,8217,822c,826f,8272,82b1,82b8,82e5,82f1,843d,8449,85ac,85e4,884c,8853,8868,888b,88c5,88fd,897f,8981,898b,898f,8996,899a,89a7,89aa,89b3,89e3,8a00,8a08,8a18,8a2d,8a31,8a3c,8a55,8a66,8a71,8a73,8a8c-8a8d,8a9e,8aac-8aad,8ab0,8abf,8ac7,8b58,8b77,8c37,8c61,8ca9,8cac,8cb7,8cbb,8cc7,8cea,8cfc,8d64,8d77,8d85,8d8a,8db3,8def,8eab,8eca,8ee2,8efd,8f09,8fba,8fbc,8fd1,8fd4,8ffd,9001,901a,901f-9020,9023,9031-9032,904a-904b,904e,9053-9055,9060,9069,9078,90e8,90fd,914d,9152,91cd-91cf,91d1,9244,9280,9332,9577,9580,9589,958b,9593,95a2,95b2,962a,9632,9650,9662,9664,967a,969b,96c6,96d1,96e2-96e3,96fb,9752,9759,975e,9762,97f3,9802,9805-9806,982d,984c-984d,9854,9858,985e,98a8,98df,98f2,9928,9999,99ac,99c5,9a13,9ad8,9ce5,9ed2,a640-a69f,a720-a7ff,fe2e-fe2f,feff,ff01,ff06,ff08-ff09,ff0c,ff0e-ff16,ff18,ff1a,ff1e-ff1f,ff5c,ff5e,fffd";

const covered: [number, number][] = RANGES.split(",").map((range) => {
  const [from, to] = range.split("-");
  return [parseInt(from!, 16), parseInt(to ?? from!, 16)];
});

/** Whether the bundled fonts have a glyph for `codePoint`. */
export function hasGlyph(codePoint: number): boolean {
  let low = 0;
  let high = covered.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const [from, to] = covered[mid]!;
    if (codePoint < from) high = mid - 1;
    else if (codePoint > to) low = mid + 1;
    else return true;
  }
  return false;
}

// Joiners and variation selectors only change how neighbours join up. Without a font that does it
// they are noise, so they're dropped rather than turned into "?".
const INVISIBLE = /[\u200b-\u200f\u2060\ufe00-\ufe0f\u{e0100}-\u{e01ef}]/gu;

// The renderer downloads a picture for anything Unicode counts as an emoji, even when the fonts have the
// character (‼, ©). A render must not use the network, so none of those are drawn. Digits, # and * count
// too, but only as part of a keycap, so they stay. The legal marks are dropped rather than turned into "?".
const EMOJI = /(?![#*0-9])\p{Emoji}/u;
const MARKS = /[©®™]/g;

/**
 * `text` with every character the fonts can't draw (an emoji, Hangul, Arabic...) replaced by "?",
 * and runs of them collapsed to one, so the card never shows an empty box.
 */
export function renderable(text: string): string {
  let out = "";
  let lastWasGap = false;
  for (const char of text.replace(INVISIBLE, "").replace(MARKS, "").normalize("NFC")) {
    const ok = hasGlyph(char.codePointAt(0)!) && !/[\p{Cc}\p{Cf}]/u.test(char) && !EMOJI.test(char);
    if (ok) {
      out += char;
      lastWasGap = false;
    } else if (!lastWasGap) {
      out += "?";
      lastWasGap = true;
    }
  }
  return out;
}

/** `text` made drawable and cut to at most `max` characters, ending in an ellipsis when it was cut. */
export function fitText(text: string, max: number): string {
  const chars = Array.from(renderable(text).replace(/\s+/g, " ").trim());
  return chars.length <= max
    ? chars.join("")
    : chars
        .slice(0, max - 1)
        .join("")
        .trimEnd() + "\u2026";
}
