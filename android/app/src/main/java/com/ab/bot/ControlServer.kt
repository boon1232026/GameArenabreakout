package com.ab.bot

import android.content.Context
import android.content.Intent
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.ServerSocket

// Tiny HTTP control server on the phone — Mac drives the bot over LAN.
object ControlServer {
    @Volatile var running = false
        private set
    @Volatile var port = 8765
    private var socket: ServerSocket? = null

    fun start(context: Context, port: Int = 8765) {
        if (running) return
        this.port = port
        running = true
        Thread {
            try {
                val server = ServerSocket(port)
                socket = server
                while (running) {
                    val client = runCatching { server.accept() }.getOrNull() ?: break
                    Thread { handle(context.applicationContext, client) }.start()
                }
            } catch (_: Exception) {
            } finally {
                running = false
            }
        }.start()
    }

    fun stop() {
        running = false
        runCatching { socket?.close() }
    }

    private fun handle(context: Context, client: java.net.Socket) {
        client.use { sock ->
            val reader = BufferedReader(InputStreamReader(sock.getInputStream()))
            val requestLine = reader.readLine() ?: return
            val parts = requestLine.split(' ')
            if (parts.size < 2) return
            val method = parts[0]
            val route = parts[1].substringBefore('?')
            var contentLength = 0
            while (true) {
                val line = reader.readLine() ?: break
                if (line.isEmpty()) break
                if (line.lowercase().startsWith("content-length:")) {
                    contentLength = line.substringAfter(':').trim().toIntOrNull() ?: 0
                }
            }
            val bodyChars = CharArray(contentLength)
            if (contentLength > 0) reader.read(bodyChars, 0, contentLength)
            val body = runCatching { JSONObject(String(bodyChars)) }.getOrNull() ?: JSONObject()

            val out = sock.getOutputStream()
            when {
                method == "GET" && route == "/status" -> json(out, statusJson())
                method == "GET" && route == "/screenshot.png" -> {
                    val png = CaptureService.latestPng
                    if (png == null) text(out, 503, "no frame yet")
                    else binary(out, png, "image/png")
                }
                method == "POST" && route == "/tap" ->
                    ok(out, command {
                        val x = body.optDouble("x").toFloat()
                        val y = body.optDouble("y").toFloat()
                        if (body.optBoolean("human")) it.tapHuman(x, y) else it.tapAt(x, y)
                    })
                method == "POST" && route == "/swipe" ->
                    ok(out, command {
                        it.swipe(
                            body.optDouble("x1").toFloat(), body.optDouble("y1").toFloat(),
                            body.optDouble("x2").toFloat(), body.optDouble("y2").toFloat(),
                            body.optLong("ms", 400)
                        )
                    })
                method == "POST" && route == "/text" ->
                    ok(out, command { it.typeIntoFocused(body.optString("value")) })
                method == "POST" && route == "/key" ->
                    ok(out, command { it.key(body.optString("code")) })
                method == "POST" && route == "/launch" -> {
                    val pkg = body.optString("pkg")
                    val intent = context.packageManager.getLaunchIntentForPackage(pkg)
                        ?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    if (intent != null) context.startActivity(intent)
                    ok(out, intent != null)
                }
                method == "POST" && route == "/login" -> {
                    val svc = BotAccessibilityService.instance
                    if (svc == null) ok(out, false) else {
                        svc.engine.start(
                            context,
                            method = body.optString("method", Prefs.method(context)),
                            account = body.optString("account"),
                            email = body.optString("email"),
                            password = body.optString("password"),
                        )
                        ok(out, true)
                    }
                }
                method == "POST" && route == "/stop" -> {
                    BotAccessibilityService.stopLogin()
                    ok(out, true)
                }
                method == "POST" && route == "/accounts" -> {
                    AccountQueue.set(context, body.optJSONArray("accounts"), body.optString("method", "email"))
                    ok(out, true)
                }
                else -> text(out, 404, "not found")
            }
            out.flush()
        }
    }

    private fun statusJson(): JSONObject {
        val engine = BotAccessibilityService.instance?.engine
        return JSONObject()
            .put("engine", engine?.state?.name ?: "NO_SERVICE")
            .put("lastText", engine?.lastText ?: "")
            .put("lastStatus", engine?.lastStatus ?: "")
            .put("capture", CaptureService.latestPng != null)
            .put("captureRunning", CaptureService.running)
            .put("captureError", CaptureService.lastError)
            .put("frames", CaptureService.frameCount)
            .put("gesture", BotAccessibilityService.instance?.lastGestureResult ?: "")
            .put("accounts", AccountQueue.size())
    }

    private fun command(block: (BotAccessibilityService) -> Unit): Boolean {
        val svc = BotAccessibilityService.instance ?: return false
        block(svc)
        return true
    }

    private fun json(out: OutputStream, obj: JSONObject) = send(out, 200, "application/json", obj.toString().toByteArray())
    private fun ok(out: OutputStream, success: Boolean) = json(out, JSONObject().put("ok", success))
    private fun text(out: OutputStream, code: Int, message: String) = send(out, code, "text/plain", message.toByteArray())
    private fun binary(out: OutputStream, data: ByteArray, type: String) = send(out, 200, type, data)

    private fun send(out: OutputStream, code: Int, type: String, data: ByteArray) {
        val reason = if (code == 200) "OK" else if (code == 404) "Not Found" else "Error"
        out.write("HTTP/1.1 $code $reason\r\ncontent-type: $type\r\ncontent-length: ${data.size}\r\nconnection: close\r\n\r\n".toByteArray())
        out.write(data)
    }
}
