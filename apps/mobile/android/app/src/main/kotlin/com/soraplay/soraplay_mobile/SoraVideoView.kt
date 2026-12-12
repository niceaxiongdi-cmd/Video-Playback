package com.soraplay.soraplay_mobile

import android.content.Context
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.view.Surface
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodChannel
import io.flutter.view.TextureRegistry

internal class SoraVideoView(
    context: Context,
    messenger: BinaryMessenger,
    private val texture: TextureRegistry.SurfaceTextureEntry,
    options: Map<*, *>,
) {
    private val player = MediaPlayer()
    private val surface = Surface(texture.surfaceTexture())
    private val channel = MethodChannel(messenger, "soraplay/video/" + texture.id())
    private val url = options["url"] as? String
    private val headers = mutableMapOf("android-allow-cross-domain-redirect" to "0").apply {
        (options["cookie"] as? String)?.let { put("Cookie", it) }
    }
    private var ready = false
    private var failed = false
    private var hasFrame = false
    private var completed = false
    private var playWhenReady = options["playing"] == true
    private val initialPosition = (options["position"] as? Int ?: 0).coerceAtLeast(0)

    init {
        player.setOnPreparedListener {
            ready = true
            seek(initialPosition)
            if (playWhenReady) player.start()
        }
        player.setOnVideoSizeChangedListener { _, width, height ->
            if (width > 0 && height > 0) texture.surfaceTexture().setDefaultBufferSize(width, height)
        }
        player.setOnSeekCompleteListener { hasFrame = true }
        player.setOnInfoListener { _, info, _ ->
            if (info == MediaPlayer.MEDIA_INFO_VIDEO_RENDERING_START) hasFrame = true
            false
        }
        player.setOnCompletionListener {
            completed = true
            playWhenReady = false
        }
        player.setOnErrorListener { _, _, _ ->
            failed = true
            ready = false
            true
        }
        try {
            player.setSurface(surface)
            player.setDataSource(context, Uri.parse(requireNotNull(url)), headers)
            player.prepareAsync()
        } catch (_: Exception) {
            failed = true
        }
        channel.setMethodCallHandler { call, result ->
            when (call.method) {
                "status" -> result.success(mapOf(
                    "ready" to ready,
                    "failed" to failed,
                    "hasFrame" to hasFrame,
                    "width" to if (ready) player.videoWidth else 0,
                    "height" to if (ready) player.videoHeight else 0,
                    "playing" to (ready && player.isPlaying),
                    "position" to if (ready) player.currentPosition else 0,
                    "duration" to if (ready) player.duration.coerceAtLeast(0) else 0,
                ))
                "play" -> {
                    playWhenReady = true
                    if (ready) {
                        if (completed) seek(0)
                        completed = false
                        player.start()
                    }
                    result.success(null)
                }
                "pause" -> {
                    playWhenReady = false
                    if (ready && player.isPlaying) player.pause()
                    result.success(null)
                }
                "rate" -> {
                    if (ready && android.os.Build.VERSION.SDK_INT >= 23) {
                        val running = player.isPlaying
                        player.playbackParams = player.playbackParams.setSpeed((call.arguments as Int) / 100f)
                        if (!running) player.pause()
                    }
                    result.success(null)
                }
                "seek" -> {
                    val requested = call.arguments as? Int
                    if (!ready || requested == null) {
                        result.error("seek", "Video is not ready to seek", null)
                    } else {
                        completed = false
                        seek(requested)
                        result.success(null)
                    }
                }
                else -> result.notImplemented()
            }
        }
    }

    private fun seek(position: Int) {
        val target = position.coerceIn(0, player.duration.coerceAtLeast(0))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            player.seekTo(target.toLong(), MediaPlayer.SEEK_CLOSEST)
        } else {
            @Suppress("DEPRECATION")
            player.seekTo(target)
        }
    }

    fun dispose() {
        channel.setMethodCallHandler(null)
        player.release()
        surface.release()
        texture.release()
    }
}
