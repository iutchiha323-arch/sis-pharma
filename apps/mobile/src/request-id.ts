// One new request id (a version 4 UUID) from the random bytes of the device. A screen makes ONE for each form it opens, so the same operation
// sent twice (a double tap, a retry after a lost answer) is refused by the core as a repeat instead of being applied twice.
import * as Crypto from "expo-crypto";
import { uuidV4FromBytes } from "@sis/ui";

export function newRequestId(): string {
  return uuidV4FromBytes(Crypto.getRandomBytes(16));
}
