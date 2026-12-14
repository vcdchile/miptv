package com.mitv.player

import android.content.Context
import android.util.Base64
import java.security.MessageDigest

/**
 * La URL de la lista (y el token opcional) viajan ofuscados dentro del APK; la interfaz nunca los muestra.
 * Si el administrador cambia la lista desde la app, la nueva URL se guarda ofuscada en el almacenamiento privado.
 */
object Secret {
    private val KEY = "mitv-2026-k".toByteArray()
    private const val PREFS = "cfg"
    private const val K_URL = "u"

    private fun xor(data: ByteArray): ByteArray =
        ByteArray(data.size) { i -> (data[i].toInt() xor KEY[i % KEY.size].toInt()).toByte() }

    private fun decode(value: String): String {
        if (value.isEmpty()) return ""
        return try {
            String(xor(Base64.decode(value, Base64.NO_WRAP)), Charsets.UTF_8)
        } catch (e: Exception) {
            ""
        }
    }

    private fun encode(text: String): String =
        Base64.encodeToString(xor(text.toByteArray(Charsets.UTF_8)), Base64.NO_WRAP)

    fun playlistUrl(ctx: Context): String {
        val saved = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(K_URL, null)
        if (!saved.isNullOrEmpty()) {
            val d = decode(saved)
            if (d.isNotEmpty()) return d
        }
        return decode(BuildConfig.PL)
    }

    fun token(): String = decode(BuildConfig.TK)

    fun setOverride(ctx: Context, url: String) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(K_URL, encode(url)).apply()
    }

    fun clearOverride(ctx: Context) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(K_URL).apply()
    }

    fun adminEnabled(): Boolean = BuildConfig.PIN.isNotEmpty()

    fun checkPin(pin: String): Boolean {
        if (BuildConfig.PIN.isEmpty()) return false
        val hash = MessageDigest.getInstance("SHA-256")
            .digest(pin.toByteArray()).joinToString("") { "%02x".format(it) }
        return hash == BuildConfig.PIN
    }
}
