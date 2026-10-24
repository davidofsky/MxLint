import type { Microflows } from "@mendix/extensions-api";
import { MfObject, textWidth } from "./graph";

/**
 * How Studio Pro's microflow editor lays out an activity's caption: inside a 2px border and 3px padding, after a 20px
 * icon with 3px margin, in 14px lines, as many as fit in the height, wrapped like CSS `word-break: break-word` (at
 * spaces, and a word too long for a line anywhere).
 */
const CAPTION_INSET = 2 * 2 + 2 * 3 + 20 + 3;
const LINE_HEIGHT = 14;
/** How far a width may change to make a caption break at underscores. */
const NARROWER = 30;
const WIDER = 60;
const MIN_WIDTH = 60;
/**
 * The editor measures text slightly differently from a canvas; a break only counts when it holds with this much room
 * to spare either way.
 */
const SLACK = 1;

/** The caption Studio Pro shows on an activity, when it is one worth fitting (one with underscores in it). */
export function activityCaption(obj: MfObject): string | undefined {
    if (obj.$Type !== "Microflows$ActionActivity") return undefined;
    let caption: string | undefined;
    if (!obj.autoGenerateCaption) caption = obj.caption;
    else {
        // Calls show the flow they call, without its module.
        const action = obj.action as (Microflows.MicroflowAction & Record<string, any>) | null;
        if (action?.$Type === "Microflows$MicroflowCallAction") caption = action.microflowCall?.microflow?.split(".").pop();
        if (action?.$Type === "Microflows$NanoflowCallAction") caption = action.nanoflowCall?.nanoflow?.split(".").pop();
    }
    return caption && caption.includes("_") ? caption : undefined;
}

/**
 * A width for the activity at which every line break in its caption falls before or after an underscore (or at a
 * space) and the whole caption shows: the current width when it already does, otherwise the closest such width within
 * a small range. Undefined when there is none, or the caption fits on one line anyway.
 */
export function captionWidth(obj: MfObject): number | undefined {
    const caption = activityCaption(obj);
    if (!caption) return undefined;
    const current = obj.size.width;
    const maxLines = Math.max(1, Math.floor((obj.size.height - 2 * 3) / LINE_HEIGHT));
    if (textWidth(caption) <= current - CAPTION_INSET - SLACK) return undefined;
    const candidates = [current];
    for (let d = 1; d <= Math.max(NARROWER, WIDER); d++) {
        if (d <= WIDER) candidates.push(current + d);
        if (d <= NARROWER && current - d >= MIN_WIDTH) candidates.push(current - d);
    }
    return candidates.find(width => breaksWell(caption, width - CAPTION_INSET, maxLines));
}

/** Whether the caption, wrapped at this text width, shows in full and only breaks at underscores and spaces. */
function breaksWell(caption: string, width: number, maxLines: number): boolean {
    const lines = wrap(caption, width);
    if (!lines || lines.length > maxLines) return false;
    for (let i = 0; i + 1 < lines.length; i++) {
        const { text, endsAtSpace } = lines[i];
        if (!endsAtSpace && !text.endsWith("_") && !lines[i + 1].text.startsWith("_")) return false;
    }
    return true;
}

interface Line {
    text: string;
    /** The line was broken at a space (which is not shown). */
    endsAtSpace: boolean;
}

/**
 * Wraps text like the editor: whole words while they fit, a word too long for a line broken where the line is full.
 * Undefined when a break is too close to call (within `SLACK`).
 */
function wrap(text: string, width: number): Line[] | undefined {
    const lines: Line[] = [];
    let line = "";
    const fits = (candidate: string): boolean | undefined => {
        const w = textWidth(candidate);
        if (Math.abs(w - width) < SLACK) return undefined;
        return w < width;
    };
    for (const word of text.split(" ")) {
        const joined = line ? `${line} ${word}` : word;
        const ok = fits(joined);
        if (ok === undefined) return undefined;
        if (ok) {
            line = joined;
            continue;
        }
        if (line) lines.push({ text: line, endsAtSpace: true });
        // The word on a line of its own, broken wherever it is full.
        let rest = word;
        for (;;) {
            const whole = fits(rest);
            if (whole === undefined) return undefined;
            if (whole) break;
            let n = 1;
            while (n < rest.length) {
                const more = fits(rest.slice(0, n + 1));
                if (more === undefined) return undefined;
                if (!more) break;
                n++;
            }
            lines.push({ text: rest.slice(0, n), endsAtSpace: false });
            rest = rest.slice(n);
        }
        line = rest;
    }
    if (line) lines.push({ text: line, endsAtSpace: false });
    return lines;
}
