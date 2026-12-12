package com.soraplay.soraplay_mobile

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.pm.PackageManager
import android.webkit.*
import io.flutter.plugin.common.MethodChannel
import org.json.JSONObject

/** Only the bundled WebRTC code runs here. Room data is passed as JSON, never HTML. */
class CinemaAudio(private val activity: Activity, private val channel: MethodChannel) {
    private var engine: WebView? = null
    private var ready = false
    private val queue = mutableListOf<String>()
    private val origin = "https://cinema.soraplay.invalid/"

    init {
        channel.setMethodCallHandler { call, result ->
            try {
                when (call.method) {
                    "close" -> close()
                    "event" -> {
                        if (engine == null) create()
                        val script = "receive(JSON.parse(" + JSONObject.quote(call.arguments as String) + "))"
                        if (ready) engine?.evaluateJavascript(script, null) else queue.add(script)
                    }
                    else -> { result.notImplemented(); return@setMethodCallHandler }
                }
                result.success(null)
            } catch (_: Exception) {
                close()
                result.error("voice", "无法启动影院语音，请检查系统 WebView", null)
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun create() {
        val source = activity.assets.open("cinema-voice.js").bufferedReader().use { it.readText() }
        val view = WebView(activity)
        engine = view
        view.settings.apply {
            javaScriptEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            blockNetworkLoads = true
        }
        view.webViewClient = object: WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, url: String) = true
            override fun onPageFinished(v: WebView, url: String) {
                if (engine !== v || ready) return
                ready = true
                queue.forEach { v.evaluateJavascript(it, null) }
                queue.clear()
            }
        }
        view.webChromeClient = object: WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                if (engine === view && request.origin.toString().trimEnd('/') == origin.trimEnd('/') &&
                    request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE) &&
                    activity.checkCallingOrSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                } else request.deny()
            }
        }
        view.addJavascriptInterface(object {
            @JavascriptInterface fun emit(value: String) {
                activity.runOnUiThread { if (engine === view) channel.invokeMethod("event", value) }
            }
        }, "CinemaBridge")
        val html = """<html><head><meta charset="utf-8"></head><body><script>
            $source
            function publish(data) { CinemaBridge.emit(JSON.stringify(data)); return true; }
            const rtc = new exports.CinemaVoice(publish,
              message => publish({type:'notice', message}),
              () => publish({type:'mic',enabled:false}));
            async function receive(e) {
              try {
                switch(e.type) {
                  case 'ready': rtc.ready(e.connectionId, e.iceServers); break;
                  case 'members': rtc.members(e.participants); break;
                  case 'join': rtc.join(); await rtc.playAudio(); break;
                  case 'voice-signal': rtc.signal(e.from,e.signal); break;
                  case 'mic':
                    if(e.enabled) publish({type:'mic',enabled:await rtc.enableMicrophone()});
                    else { rtc.disableMicrophone(); publish({type:'mic',enabled:false}); }
                    break;
                  case 'volume': rtc.changeVolume(e.kind,e.value,e.userId); break;
                  case 'resume': await rtc.playAudio(); break;
                }
              } catch(error) {
                publish({type:'notice',message:error.message});
                if(e.type==='mic') publish({type:'mic',enabled:false});
              }
            }
        </script></body></html>"""
        view.loadDataWithBaseURL(origin, html, "text/html", "UTF-8", null)
    }

    fun close() {
        ready = false
        queue.clear()
        val view = engine
        engine = null
        view?.removeJavascriptInterface("CinemaBridge")
        view?.destroy()
    }
}
