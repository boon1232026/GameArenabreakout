package com.ab.bot

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

// Account queue — pushed from the Mac driver via /accounts, imported from a
// file on the device, or restored from SharedPreferences.
object AccountQueue {
    private val accounts = mutableListOf<JSONObject>()
    @Volatile var method = "email"

    fun set(context: Context, array: JSONArray?, method: String) {
        accounts.clear()
        this.method = method
        if (array != null) {
            for (i in 0 until array.length()) accounts.add(array.getJSONObject(i))
        }
        persist(context)
    }

    fun add(context: Context, email: String, password: String, accountName: String = "") {
        accounts.add(JSONObject()
            .put("email", email)
            .put("password", password)
            .put("account", accountName))
        persist(context)
    }

    fun load(context: Context) {
        val json = context.getSharedPreferences("ab_bot_prefs", Context.MODE_PRIVATE)
            .getString("queue", null) ?: return
        runCatching {
            val array = JSONArray(json)
            accounts.clear()
            for (i in 0 until array.length()) accounts.add(array.getJSONObject(i))
        }
    }

    private fun persist(context: Context) {
        context.getSharedPreferences("ab_bot_prefs", Context.MODE_PRIVATE)
            .edit().putString("queue", JSONArray(accounts).toString()).apply()
    }

    fun size() = accounts.size
    fun all(): List<JSONObject> = accounts.toList()
    fun next(): JSONObject? = accounts.firstOrNull()
}
