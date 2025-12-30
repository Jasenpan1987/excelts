import { dateToDos, parseDosDateTimeUTC } from "./dos-date-time";
import {
  buildExtendedTimestampExtraFieldFromDate,
  parseExtendedTimestampMtimeUnixSeconds
} from "./zip-extra";

/**
 * How to write timestamps in ZIP headers.
 *
 * ZIP always has DOS date/time fields; `dos+utc` additionally writes the Info-ZIP
 * extended timestamp extra field (0x5455) for a UTC mtime.
 */
export type ZipTimestampMode = "dos" | "dos+utc";

export function resolveZipLastModifiedDateFromUnixSeconds(
  dosDate: number,
  dosTime: number,
  mtimeUnixSeconds?: number
): Date {
  if (mtimeUnixSeconds === undefined) {
    return parseDosDateTimeUTC(dosDate, dosTime);
  }
  return new Date(mtimeUnixSeconds * 1000);
}

export function resolveZipLastModifiedDateFromExtraField(
  dosDate: number,
  dosTime: number,
  extraField: Uint8Array
): Date {
  const unixSeconds = parseExtendedTimestampMtimeUnixSeconds(extraField);
  return resolveZipLastModifiedDateFromUnixSeconds(dosDate, dosTime, unixSeconds);
}

export function buildZipTimestampExtraField(modTime: Date, mode: ZipTimestampMode): Uint8Array {
  return mode === "dos+utc" ? buildExtendedTimestampExtraFieldFromDate(modTime) : new Uint8Array(0);
}

export function dateToZipDos(modTime: Date): { dosTime: number; dosDate: number } {
  const [dosTime, dosDate] = dateToDos(modTime);
  return { dosTime, dosDate };
}
