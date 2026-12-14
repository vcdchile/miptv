package com.mitv.player

data class Channel(
    val name: String,
    val url: String,
    val group: String,
    val logo: String?
)

object M3uParser {
    private const val DEFAULT_GROUP = "Sin categoría"
    private val attrRegex = Regex("([\\w-]+)=\"([^\"]*)\"")

    fun parse(text: String): List<Channel> {
        val result = ArrayList<Channel>()
        var name: String? = null
        var group = DEFAULT_GROUP
        var logo: String? = null

        for (raw in text.lineSequence()) {
            val line = raw.trim().removePrefix("\uFEFF")
            if (line.isEmpty()) continue

            when {
                line.startsWith("#EXTINF", ignoreCase = true) -> {
                    val attrs = attrRegex.findAll(line)
                        .associate { it.groupValues[1].lowercase() to it.groupValues[2] }
                    group = attrs["group-title"]?.trim().orEmpty().ifEmpty { DEFAULT_GROUP }
                    logo = attrs["tvg-logo"]?.trim()?.takeIf { it.isNotEmpty() }

                    val from = maxOf(line.lastIndexOf('"'), 0)
                    val comma = line.indexOf(',', from)
                    val title = if (comma >= 0) line.substring(comma + 1).trim() else ""
                    name = title.ifEmpty { attrs["tvg-name"]?.trim().orEmpty() }.ifEmpty { "Canal" }
                }
                line.startsWith("#EXTGRP:", ignoreCase = true) -> {
                    val g = line.substringAfter(":").trim()
                    if (g.isNotEmpty()) group = g
                }
                line.startsWith("#") -> Unit
                else -> {
                    if (name != null) result.add(Channel(name, line, group, logo))
                    name = null
                    group = DEFAULT_GROUP
                    logo = null
                }
            }
        }
        return result
    }
}
