package com.soraplay.soraplay_mobile

import android.Manifest.permission.*
import android.annotation.SuppressLint
import android.app.Activity
import android.app.Dialog
import android.content.Intent
import android.content.pm.PackageManager
import android.location.*
import android.media.*
import android.net.Uri
import android.os.*
import android.speech.*
import android.widget.MediaController
import android.widget.VideoView
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import io.flutter.plugin.common.MethodChannel.Result
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder

class ChatMedia(private val host: Activity): MethodChannel.MethodCallHandler {
    private val main = Handler(Looper.getMainLooper())
    private var permission: Result? = null
    private var recorder: AudioRecord? = null
    private var recording: File? = null
    private var worker: Thread? = null
    private var player: MediaPlayer? = null
    private var playResult: Result? = null
    private var speech: SpeechRecognizer? = null
    private var cancelSpeech: (() -> Unit)? = null
    private var cancelLocation: (() -> Unit)? = null
    private var video: Dialog? = null

    private fun has(name: String) = host.checkCallingOrSelfPermission(name) == PackageManager.PERMISSION_GRANTED

    fun permissions(code: Int) {
        if (code != 842 && code != 843) return
        val answer = permission ?: return
        permission = null
        answer.success(has(if (code == 842) RECORD_AUDIO else ACCESS_COARSE_LOCATION))
    }

    override fun onMethodCall(call: MethodCall, result: Result) {
        try {
            when(call.method) {
                "mic", "gps" -> {
                    val mic = call.method == "mic"
                    val names = if (mic) arrayOf(RECORD_AUDIO) else arrayOf(ACCESS_COARSE_LOCATION, ACCESS_FINE_LOCATION)
                    if (has(names.first())) result.success(true)
                    else if (Build.VERSION.SDK_INT < 23 || permission != null) result.success(false)
                    else {
                        permission = result
                        host.requestPermissions(names, if(mic) 842 else 843)
                    }
                }
                "start" -> { start(); result.success(null) }
                "finish" -> result.success(finish()?.path)
                "cancel" -> { finish()?.delete(); result.success(null) }
                "play" -> play(call.arguments as String, result)
                "stopAudio" -> { stopAudio(); result.success(null) }
                "stop" -> { stop(); result.success(null) }
                "video" -> { showVideo(call.arguments as String); result.success(null) }
                "transcribe" -> transcribe(File(call.arguments as String), result)
                "location" -> location(result)
                "map" -> {
                    host.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("geo:" + call.arguments + "?q=" + call.arguments)))
                    result.success(null)
                }
                else -> result.notImplemented()
            }
        } catch (_: Exception) {
            if(call.method=="start") finish()?.delete()
            result.error("chat", if(call.method=="map") "未找到可用的地图应用" else "当前设备无法执行该操作，请检查权限和系统服务", null)
        }
    }

    @SuppressLint("MissingPermission")
    private fun start() {
        stop()
        check(has(RECORD_AUDIO))
        val size = maxOf(4096, AudioRecord.getMinBufferSize(16000, 16, 2))
        val source = AudioRecord(MediaRecorder.AudioSource.MIC, 16000,
            AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, size)
        recorder = source
        val file = File.createTempFile("voice-", ".wav", host.cacheDir)
        recording = file
        source.startRecording()
        check(source.recordingState == AudioRecord.RECORDSTATE_RECORDING)
        worker = Thread {
            try {
                RandomAccessFile(file, "rw").use { out ->
                    out.seek(44)
                    val buffer = ByteArray(size)
                    while (source.recordingState == AudioRecord.RECORDSTATE_RECORDING && out.length() < 1920044) {
                        val count = source.read(buffer,0,buffer.size)
                        if (count <= 0) break
                        out.write(buffer,0,count)
                    }
                    val length = out.length().toInt() - 44
                    val header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
                        .put("RIFF".toByteArray()).putInt(length+36).put("WAVEfmt ".toByteArray())
                        .putInt(16).putShort(1).putShort(1).putInt(16000).putInt(32000)
                        .putShort(2).putShort(16).put("data".toByteArray()).putInt(length)
                    out.seek(0)
                    out.write(header.array())
                }
            } catch (_: Exception) { file.delete() }
        }.also { it.start() }
    }

    private fun finish(): File? {
        val source = recorder ?: return null
        recorder = null
        runCatching { source.stop() }
        worker?.join(800)
        source.release()
        val file = recording
        recording = null
        if (file == null || file.length() < 12844 || worker?.isAlive == true) {
            file?.delete()
            return null
        }
        return file
    }

    private fun stopAudio() {
        player?.release()
        player = null
        playResult?.success(null)
        playResult = null
    }

    private fun play(path: String, result: Result) {
        stopAudio()
        player = MediaPlayer().apply {
            setDataSource(path)
            setOnCompletionListener { stopAudio() }
            setOnErrorListener { _,_,_ ->
                playResult?.error("play","语音播放失败",null)
                playResult = null
                stopAudio()
                true
            }
            setOnPreparedListener { it.start() }
            prepareAsync()
        }
        playResult = result
    }

    private fun showVideo(path: String) {
        stopAudio()
        val dialog = Dialog(host, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
        val view = VideoView(host)
        dialog.setContentView(view)
        view.setMediaController(MediaController(host))
        view.setVideoPath(path)
        dialog.setOnDismissListener { view.stopPlayback(); video = null }
        video = dialog
        dialog.show()
        view.start()
    }

    @SuppressLint("MissingPermission")
    private fun location(result: Result) {
        val manager = host.getSystemService(Activity.LOCATION_SERVICE) as LocationManager
        val providers = listOf(LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER)
            .filter { manager.isProviderEnabled(it) && (it != LocationManager.GPS_PROVIDER || has(ACCESS_FINE_LOCATION)) }
        if (providers.isEmpty()) return result.error("gps","请打开定位服务并允许位置权限",null)
        cancelLocation?.invoke()
        val listener = object: LocationListener {
            var done = false
            fun complete(point: Location?) {
                if (done) return
                done = true
                manager.removeUpdates(this)
                cancelLocation = null
                if (point == null) result.error("gps","暂时无法定位，请稍后重试",null)
                else result.success(listOf(point.latitude, point.longitude))
            }
            override fun onLocationChanged(point: Location) = complete(point)
            override fun onProviderEnabled(name: String) {}
            override fun onProviderDisabled(name: String) {}
            override fun onStatusChanged(name: String?, status: Int, extras: Bundle?) {}
        }
        cancelLocation = { listener.complete(null) }
        main.postDelayed({ listener.complete(null) }, 15000)
        providers.forEach { manager.requestLocationUpdates(it, 0L, 0f, listener, Looper.getMainLooper()) }
    }

    private fun transcribe(file: File, result: Result) {
        if(Build.VERSION.SDK_INT < 33 || !SpeechRecognizer.isRecognitionAvailable(host))
            return result.error("asr","此设备不支持录音转文字",null)
        cancelSpeech?.invoke()
        val data = file.readBytes()
        if(data.size !in 45..2097152 || String(data,0,4)!="RIFF" || String(data,36,4)!="data")
            return result.error("asr","不支持的语音格式",null)
        val engine = if (SpeechRecognizer.isOnDeviceRecognitionAvailable(host))
            SpeechRecognizer.createOnDeviceSpeechRecognizer(host) else SpeechRecognizer.createSpeechRecognizer(host)
        speech = engine
        val pipe = ParcelFileDescriptor.createPipe()
        fun complete(text: String?) {
            if(speech !== engine) return
            speech = null
            cancelSpeech = null
            engine.destroy()
            pipe[0].close()
            if(text.isNullOrBlank()) result.error("asr","系统未能识别录音，请检查中文语音识别服务",null)
            else result.success(text)
        }
        cancelSpeech = { complete(null) }
        engine.setRecognitionListener(object: RecognitionListener {
            override fun onResults(bundle: Bundle) = complete(bundle.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull())
            override fun onError(code: Int) = complete(null)
            override fun onReadyForSpeech(p:Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rms:Float) {}
            override fun onBufferReceived(data:ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onPartialResults(p:Bundle?) {}
            override fun onEvent(type:Int,p:Bundle?) {}
        })
        engine.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE,"zh-CN")
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL,RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE,true)
            putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE,pipe[0])
            putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT,1)
            putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE,16000)
            putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING,AudioFormat.ENCODING_PCM_16BIT)
        })
        Thread { runCatching { ParcelFileDescriptor.AutoCloseOutputStream(pipe[1]).use { it.write(data,44,data.size-44) } } }.start()
        main.postDelayed({ complete(null) },75000)
    }

    fun stop() {
        finish()?.delete()
        stopAudio()
        cancelSpeech?.invoke()
        cancelLocation?.invoke()
        video?.dismiss()
    }

    fun close() { stop(); main.removeCallbacksAndMessages(null) }
}
