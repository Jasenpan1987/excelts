export function sumUint8ArrayLengths(arrays: readonly Uint8Array[]): number {
  let totalLength = 0;
  for (let i = 0; i < arrays.length; i++) {
    totalLength += arrays[i].length;
  }
  return totalLength;
}

export function concatUint8Arrays(arrays: readonly Uint8Array[]): Uint8Array {
  const len = arrays.length;
  if (len === 0) {
    return new Uint8Array(0);
  }
  if (len === 1) {
    return arrays[0];
  }

  const totalLength = sumUint8ArrayLengths(arrays);
  const result = new Uint8Array(totalLength);

  let offset = 0;
  for (let i = 0; i < len; i++) {
    const arr = arrays[i];
    result.set(arr, offset);
    offset += arr.length;
  }

  return result;
}
