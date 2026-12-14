package com.mitv.player

import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.os.Bundle
import android.os.SystemClock
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.View
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.recyclerview.widget.GridLayoutManager
import com.mitv.player.databinding.ActivityMainBinding
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import kotlin.math.max

class MainActivity : AppCompatActivity() {

    private enum class Tab { FAV, ALL, CATS }

    companion object {
        private const val AUTO_REFRESH_AFTER_MS = 10 * 60 * 1000L
    }

    private lateinit var b: ActivityMainBinding
    private val io = Executors.newSingleThreadExecutor()

    private var all: List<Channel> = emptyList()
    private var tab = Tab.ALL
    private var openedGroup: String? = null
    private var query = ""
    private var loading = false
    private var lastRefreshAt = 0L
    private var errorMsg: String? = null
    private val favs = HashSet<String>()

    private var chSpan = 4
    private var catSpan = 2

    private lateinit var grid: GridLayoutManager
    private lateinit var channelAdapter: ChannelAdapter
    private lateinit var categoryAdapter: CategoryAdapter

    private val backCallback = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            openedGroup = null
            render()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        b = ActivityMainBinding.inflate(layoutInflater)
        setContentView(b.root)
        onBackPressedDispatcher.addCallback(this, backCallback)

        favs.addAll(getSharedPreferences("fav", MODE_PRIVATE).getStringSet("urls", emptySet()) ?: emptySet())

        channelAdapter = ChannelAdapter(
            onClick = { pos -> play(pos) },
            onLongClick = { ch, pos -> toggleFav(ch, pos) },
            isFav = { it.url in favs }
        )
        categoryAdapter = CategoryAdapter { g ->
            openedGroup = g
            render()
            b.list.scrollToPosition(0)
        }

        grid = GridLayoutManager(this, chSpan)
        b.list.layoutManager = grid
        updateSpan()

        b.tabFav.setOnClickListener { selectTab(Tab.FAV) }
        b.tabAll.setOnClickListener { selectTab(Tab.ALL) }
        b.tabCats.setOnClickListener { selectTab(Tab.CATS) }

        b.btnSearch.setOnClickListener { toggleSearch() }
        b.btnRefresh.setOnClickListener { load(manual = true) }
        // Pulsación larga en "actualizar" = acceso oculto de administrador (pide PIN).
        b.btnRefresh.setOnLongClickListener {
            openAdmin()
            true
        }
        b.swipe.setColorSchemeResources(R.color.accent)
        b.swipe.setProgressBackgroundColorSchemeResource(R.color.surface)
        b.swipe.setOnRefreshListener { load(manual = true) }

        b.search.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
            override fun afterTextChanged(s: Editable?) {
                query = s?.toString()?.trim().orEmpty()
                render()
            }
        })
        b.search.setOnEditorActionListener { _, _, _ ->
            hideKeyboard()
            true
        }

        render()
        b.tabAll.requestFocus()
        load(manual = false)   // cada vez que se abre la app busca actualización
    }

    override fun onStart() {
        super.onStart()
        // Al volver a la app después de un rato, vuelve a buscar actualización.
        if (!loading && lastRefreshAt != 0L &&
            SystemClock.elapsedRealtime() - lastRefreshAt > AUTO_REFRESH_AFTER_MS
        ) {
            load(manual = false)
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        updateSpan()
    }

    // ---------------------------------------------------------------- carga de la lista

    private fun cacheFile() = File(filesDir, "pl.cache")

    private fun setLoading(on: Boolean) {
        loading = on
        b.progress.visibility = if (on) View.VISIBLE else View.GONE
        b.btnRefresh.alpha = if (on) 0.4f else 1f
        if (!on) b.swipe.isRefreshing = false
    }

    private fun load(manual: Boolean) {
        if (loading) {
            b.swipe.isRefreshing = false
            return
        }
        val url = Secret.playlistUrl(this)
        if (url.isEmpty()) {
            errorMsg = getString(R.string.no_playlist)
            b.swipe.isRefreshing = false
            render()
            return
        }
        val token = Secret.token()
        setLoading(true)

        io.execute {
            val cache = cacheFile()
            val oldText: String? = try {
                if (cache.exists()) cache.readText() else null
            } catch (e: Exception) {
                null
            }

            // Arranque rápido: muestra primero la copia guardada y luego actualiza.
            if (all.isEmpty() && !oldText.isNullOrEmpty()) {
                val cached = M3uParser.parse(oldText)
                if (cached.isNotEmpty()) {
                    runOnUiThread {
                        if (!isDestroyed) {
                            all = cached
                            render()
                        }
                    }
                }
            }

            try {
                val text = download(url, token)
                val list = M3uParser.parse(text)
                if (list.isEmpty()) throw IOException("lista vacía")
                cache.writeText(text)
                val changed = text != oldText
                runOnUiThread {
                    if (isDestroyed) return@runOnUiThread
                    all = list
                    errorMsg = null
                    lastRefreshAt = SystemClock.elapsedRealtime()
                    render()
                    if (manual || changed) {
                        Toast.makeText(this, getString(R.string.updated, list.size), Toast.LENGTH_SHORT).show()
                    }
                }
            } catch (e: Exception) {
                runOnUiThread {
                    if (isDestroyed) return@runOnUiThread
                    if (all.isEmpty()) {
                        errorMsg = getString(R.string.load_error)
                        render()
                    } else {
                        Toast.makeText(this, R.string.offline_cached, Toast.LENGTH_LONG).show()
                    }
                }
            } finally {
                runOnUiThread { if (!isDestroyed) setLoading(false) }
            }
        }
    }

    /** Descarga siguiendo redirecciones a mano (los enlaces bit.ly pasan de http a https). */
    private fun download(start: String, token: String): String {
        var current = start
        for (hop in 0..6) {
            val u = URL(current)
            val conn = u.openConnection() as HttpURLConnection
            conn.instanceFollowRedirects = false
            conn.connectTimeout = 15000
            conn.readTimeout = 30000
            conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 12) MiTV/1.0")
            conn.setRequestProperty("Cache-Control", "no-cache")
            val host = u.host.lowercase()
            // El token solo se envía a GitHub, nunca a otros sitios de la cadena de redirecciones.
            if (token.isNotEmpty() && (host == "api.github.com" || host.endsWith("githubusercontent.com"))) {
                conn.setRequestProperty("Authorization", "token $token")
                conn.setRequestProperty("Accept", "application/vnd.github.raw")
            }
            try {
                val code = conn.responseCode
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    val loc = conn.getHeaderField("Location") ?: throw IOException("redirección sin destino")
                    current = URL(u, loc).toString()
                    continue
                }
                if (code !in 200..299) throw IOException("HTTP $code")
                return conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            } finally {
                conn.disconnect()
            }
        }
        throw IOException("demasiadas redirecciones")
    }

    // ---------------------------------------------------------------- pantalla

    private fun updateSpan() {
        val widthDp = resources.displayMetrics.run { widthPixels / density }
        chSpan = max(3, (widthDp / 96f).toInt())
        catSpan = max(2, (widthDp / 160f).toInt())
        grid.spanCount = if (b.list.adapter === categoryAdapter) catSpan else chSpan
    }

    private fun selectTab(t: Tab) {
        tab = t
        openedGroup = null
        render()
        b.list.scrollToPosition(0)
    }

    private fun render() {
        b.tabFav.isSelected = tab == Tab.FAV
        b.tabAll.isSelected = tab == Tab.ALL
        b.tabCats.isSelected = tab == Tab.CATS
        backCallback.isEnabled = tab == Tab.CATS && openedGroup != null

        val showCats = tab == Tab.CATS && openedGroup == null && query.isEmpty()
        if (showCats) {
            grid.spanCount = catSpan
            if (b.list.adapter !== categoryAdapter) b.list.adapter = categoryAdapter
            val counts = LinkedHashMap<String, Int>()
            for (c in all) counts[c.group] = (counts[c.group] ?: 0) + 1
            categoryAdapter.submit(counts.map { it.key to it.value })
            b.crumb.visibility = View.GONE
            setStatus(if (all.isEmpty()) errorMsg else null)
            return
        }

        val group = openedGroup
        val base = when {
            tab == Tab.FAV -> all.filter { it.url in favs }
            tab == Tab.CATS && group != null -> all.filter { it.group == group }
            else -> all
        }
        val q = query.lowercase()
        val list = if (q.isEmpty()) base else base.filter { it.name.lowercase().contains(q) }

        grid.spanCount = chSpan
        if (b.list.adapter !== channelAdapter) b.list.adapter = channelAdapter
        channelAdapter.submit(list)

        if (tab == Tab.CATS && group != null) {
            b.crumb.text = group
            b.crumb.visibility = View.VISIBLE
        } else {
            b.crumb.visibility = View.GONE
        }

        setStatus(
            when {
                list.isNotEmpty() -> null
                all.isEmpty() -> errorMsg
                tab == Tab.FAV && q.isEmpty() -> getString(R.string.no_favs)
                else -> getString(R.string.no_results)
            }
        )
    }

    private fun setStatus(msg: String?) {
        if (msg.isNullOrEmpty()) {
            b.status.visibility = View.GONE
        } else {
            b.status.text = msg
            b.status.visibility = View.VISIBLE
        }
    }

    private fun play(position: Int) {
        val list = channelAdapter.current()
        if (position !in list.indices) return
        PlayerSession.channels = list
        PlayerSession.index = position
        startActivity(Intent(this, PlayerActivity::class.java))
    }

    private fun toggleFav(c: Channel, position: Int) {
        val added = favs.add(c.url)
        if (!added) favs.remove(c.url)
        getSharedPreferences("fav", MODE_PRIVATE).edit().putStringSet("urls", HashSet(favs)).apply()
        Toast.makeText(this, if (added) R.string.fav_added else R.string.fav_removed, Toast.LENGTH_SHORT).show()
        if (tab == Tab.FAV) render() else channelAdapter.notifyItemChanged(position)
    }

    private fun toggleSearch() {
        if (b.search.visibility == View.VISIBLE) {
            b.search.setText("")
            b.search.visibility = View.GONE
            hideKeyboard()
        } else {
            b.search.visibility = View.VISIBLE
            b.search.requestFocus()
            (getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager)
                .showSoftInput(b.search, 0)
        }
    }

    private fun hideKeyboard() {
        (getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager)
            .hideSoftInputFromWindow(b.search.windowToken, 0)
    }

    // ---------------------------------------------------------------- administrador (oculto, con PIN)

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun padded(view: View): View = FrameLayout(this).apply {
        setPadding(dp(24), dp(8), dp(24), 0)
        addView(view)
    }

    private fun openAdmin() {
        if (!Secret.adminEnabled()) {
            Toast.makeText(this, R.string.admin_unavailable, Toast.LENGTH_SHORT).show()
            return
        }
        val pin = EditText(this).apply {
            hint = getString(R.string.admin_pin_hint)
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            maxLines = 1
        }
        AlertDialog.Builder(this)
            .setTitle(R.string.admin_title)
            .setView(padded(pin))
            .setPositiveButton(R.string.admin_enter) { _, _ ->
                if (Secret.checkPin(pin.text.toString())) showAdminMenu()
                else Toast.makeText(this, R.string.admin_wrong, Toast.LENGTH_SHORT).show()
            }
            .setNegativeButton(R.string.admin_cancel, null)
            .show()
    }

    private fun showAdminMenu() {
        val items = arrayOf(getString(R.string.admin_change), getString(R.string.admin_reset))
        AlertDialog.Builder(this)
            .setTitle(R.string.admin_title)
            .setItems(items) { _, which ->
                when (which) {
                    0 -> askNewUrl()
                    1 -> {
                        Secret.clearOverride(this)
                        resetAndReload()
                        Toast.makeText(this, R.string.admin_restored, Toast.LENGTH_SHORT).show()
                    }
                }
            }
            .show()
    }

    private fun askNewUrl() {
        // El campo empieza vacío a propósito: la URL actual nunca se muestra.
        val input = EditText(this).apply {
            hint = getString(R.string.admin_new_url)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            maxLines = 1
        }
        AlertDialog.Builder(this)
            .setTitle(R.string.admin_change)
            .setView(padded(input))
            .setPositiveButton(R.string.admin_save) { _, _ ->
                val u = input.text.toString().trim()
                if (u.startsWith("http://") || u.startsWith("https://")) {
                    Secret.setOverride(this, u)
                    resetAndReload()
                    Toast.makeText(this, R.string.admin_saved, Toast.LENGTH_SHORT).show()
                } else {
                    Toast.makeText(this, R.string.admin_invalid, Toast.LENGTH_SHORT).show()
                }
            }
            .setNegativeButton(R.string.admin_cancel, null)
            .show()
    }

    private fun resetAndReload() {
        cacheFile().delete()
        all = emptyList()
        errorMsg = null
        render()
        load(manual = true)
    }
}
