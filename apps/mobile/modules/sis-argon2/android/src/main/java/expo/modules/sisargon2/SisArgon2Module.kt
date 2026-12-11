package expo.modules.sisargon2

import com.lambdapioneer.argon2kt.Argon2Kt
import com.lambdapioneer.argon2kt.Argon2Mode
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// Raw Argon2id (version 0x13). Bytes cross the JS boundary as hex strings.
// Error messages never contain the password, salt or hash.
class SisArgon2Module : Module() {
  private val argon2 by lazy { Argon2Kt() }

  override fun definition() = ModuleDefinition {
    Name("SisArgon2")

    // Runs off the main thread (AsyncFunction), so the UI stays responsive.
    AsyncFunction("hashHex") { passwordHex: String, saltHex: String, memoryKiB: Int, iterations: Int, parallelism: Int, hashLength: Int ->
      require(parallelism in 1..4) { "argon2_bad_input" }
      require(iterations in 1..10) { "argon2_bad_input" }
      require(memoryKiB in (8 * parallelism)..131072) { "argon2_bad_input" }
      require(hashLength in 16..64) { "argon2_bad_input" }
      val password = decodeHex(passwordHex)
      val salt = decodeHex(saltHex)
      try {
        require(password.size in 1..512) { "argon2_bad_input" }
        require(salt.size in 8..64) { "argon2_bad_input" }
        val result = argon2.hash(Argon2Mode.ARGON2_ID, password, salt, iterations, memoryKiB, parallelism, hashLength)
        val raw = result.rawHashAsByteArray()
        try {
          encodeHex(raw)
        } finally {
          raw.fill(0)
        }
      } finally {
        password.fill(0)
        salt.fill(0)
      }
    }
  }

  private fun decodeHex(text: String): ByteArray {
    require(text.length % 2 == 0) { "argon2_bad_hex" }
    val out = ByteArray(text.length / 2)
    for (i in out.indices) {
      val hi = Character.digit(text[2 * i], 16)
      val lo = Character.digit(text[2 * i + 1], 16)
      require(hi >= 0 && lo >= 0) { "argon2_bad_hex" }
      out[i] = ((hi shl 4) or lo).toByte()
    }
    return out
  }

  private fun encodeHex(bytes: ByteArray): String {
    val digits = "0123456789abcdef"
    val sb = StringBuilder(bytes.size * 2)
    for (b in bytes) {
      val v = b.toInt() and 0xff
      sb.append(digits[v ushr 4]).append(digits[v and 0x0f])
    }
    return sb.toString()
  }
}
