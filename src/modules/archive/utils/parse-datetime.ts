/**
 * Back-compat shim: historical unzip implementation exposed `parseDateTime`.
 *
 * The unified archive module uses `parseDosDateTimeUTC`.
 */

export { parseDosDateTimeUTC as parseDateTime } from "./dos-date-time";
