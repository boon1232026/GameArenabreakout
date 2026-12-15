package com.ab.bot

import android.content.Context

object Prefs {
    private const val FILE = "ab_bot_prefs"

    private fun prefs(context: Context) =
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun saveCredentials(context: Context, method: String, account: String, email: String, password: String) {
        prefs(context).edit()
            .putString("method", method)
            .putString("account", account)
            .putString("email", email)
            .putString("password", password)
            .apply()
    }

    fun method(context: Context) = prefs(context).getString("method", "google") ?: "google"
    fun account(context: Context) = prefs(context).getString("account", "") ?: ""
    fun email(context: Context) = prefs(context).getString("email", "") ?: ""
    fun password(context: Context) = prefs(context).getString("password", "") ?: ""
}
