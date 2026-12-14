package com.mitv.player

import android.os.Bundle
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import com.mitv.player.databinding.ActivityPlayerBinding

/** Lista de canales que se está viendo y posición actual (para cambiar de canal sin volver a la grilla). */
object PlayerSession {
    @Volatile
    var channels: List<Channel> = emptyList()
    var index: Int = 0
}

@UnstableApi
class PlayerActivity : AppCompatActivity() {

    companion object {
        private const val MAX_RETRIES = 3
    }

    private lateinit var b: ActivityPlayerBinding
    private var player: ExoPlayer? = null
    private var retries = 0

    private val hideTitle = Runnable { b.title.visibility = View.GONE }
    private val doRetry = Runnable {
        player?.let {
            it.prepare()
            it.play()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        b = ActivityPlayerBinding.inflate(layoutInflater)
        setContentView(b.root)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        if (PlayerSession.channels.isEmpty()) {
            finish()
            return
        }
        hideSystemBars()
    }

    override fun onStart() {
        super.onStart()
        if (PlayerSession.channels.isNotEmpty()) {
            initPlayer()
            startCurrent()
        }
    }

    override fun onStop() {
        super.onStop()
        releasePlayer()
    }

    private fun current(): Channel {
        val list = PlayerSession.channels
        return list[PlayerSession.index.coerceIn(0, list.size - 1)]
    }

    private fun initPlayer() {
        val http = DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15000)
            .setReadTimeoutMs(15000)
            .setUserAgent("Mozilla/5.0 (Linux; Android 12) MiTV/1.0")

        val p = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(http))
            .build()

        p.addListener(object : Player.Listener {
            override fun onPlayerError(error: PlaybackException) = handleError()
            override fun onPlaybackStateChanged(state: Int) {
                if (state == Player.STATE_READY) {
                    retries = 0
                    b.status.visibility = View.GONE
                }
            }
        })

        b.playerView.player = p
        player = p
    }

    private fun startCurrent() {
        val c = current()
        retries = 0
        b.status.removeCallbacks(doRetry)
        b.status.visibility = View.GONE

        b.title.text = c.name
        b.title.visibility = View.VISIBLE
        b.title.removeCallbacks(hideTitle)
        b.title.postDelayed(hideTitle, 4000)

        player?.apply {
            setMediaItem(MediaItem.fromUri(c.url))
            playWhenReady = true
            prepare()
        }
    }

    private fun zap(delta: Int) {
        val n = PlayerSession.channels.size
        if (n <= 1) return
        PlayerSession.index = (PlayerSession.index + delta + n) % n
        startCurrent()
    }

    private fun handleError() {
        if (retries < MAX_RETRIES) {
            retries++
            b.status.text = getString(R.string.reconnecting, retries, MAX_RETRIES)
            b.status.visibility = View.VISIBLE
            b.status.postDelayed(doRetry, 2000)
        } else {
            b.status.text = getString(R.string.play_error)
            b.status.visibility = View.VISIBLE
        }
    }

    private fun releasePlayer() {
        b.status.removeCallbacks(doRetry)
        b.title.removeCallbacks(hideTitle)
        b.playerView.player = null
        player?.release()
        player = null
    }

    /** Control remoto: CH+/CH- o flecha arriba/abajo (con los controles ocultos) cambian de canal. */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.action == KeyEvent.ACTION_DOWN) {
            when (event.keyCode) {
                KeyEvent.KEYCODE_CHANNEL_UP -> {
                    zap(-1)
                    return true
                }
                KeyEvent.KEYCODE_CHANNEL_DOWN -> {
                    zap(+1)
                    return true
                }
                KeyEvent.KEYCODE_DPAD_UP -> if (!b.playerView.isControllerFullyVisible) {
                    zap(-1)
                    return true
                }
                KeyEvent.KEYCODE_DPAD_DOWN -> if (!b.playerView.isControllerFullyVisible) {
                    zap(+1)
                    return true
                }
            }
        }
        return super.dispatchKeyEvent(event)
    }

    private fun hideSystemBars() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val c = WindowInsetsControllerCompat(window, b.root)
        c.hide(WindowInsetsCompat.Type.systemBars())
        c.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    }
}
