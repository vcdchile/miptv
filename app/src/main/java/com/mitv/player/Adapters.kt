package com.mitv.player

import android.graphics.Color
import android.graphics.drawable.Drawable
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.recyclerview.widget.RecyclerView
import com.bumptech.glide.Glide
import com.bumptech.glide.load.DataSource
import com.bumptech.glide.load.engine.GlideException
import com.bumptech.glide.request.RequestListener
import com.bumptech.glide.request.target.Target
import com.mitv.player.databinding.ItemCategoryBinding
import com.mitv.player.databinding.ItemChannelBinding

private val LETTER_COLORS = intArrayOf(
    Color.parseColor("#FF6B9D"),
    Color.parseColor("#7BE0A5"),
    Color.parseColor("#6FC3FF"),
    Color.parseColor("#FFD166"),
    Color.parseColor("#B794F6"),
    Color.parseColor("#FF9F68")
)

private fun firstLetter(name: String): String =
    name.firstOrNull { it.isLetterOrDigit() }?.uppercaseChar()?.toString() ?: "•"

private fun letterColor(name: String): Int =
    LETTER_COLORS[(name.hashCode() and 0x7fffffff) % LETTER_COLORS.size]

class ChannelAdapter(
    private val onClick: (Int) -> Unit,
    private val onLongClick: (Channel, Int) -> Unit,
    private val isFav: (Channel) -> Boolean
) : RecyclerView.Adapter<ChannelAdapter.VH>() {

    private var items: List<Channel> = emptyList()

    fun submit(list: List<Channel>) {
        items = list
        notifyDataSetChanged()
    }

    fun current(): List<Channel> = items

    class VH(val b: ItemChannelBinding) : RecyclerView.ViewHolder(b.root)

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH =
        VH(ItemChannelBinding.inflate(LayoutInflater.from(parent.context), parent, false))

    override fun getItemCount(): Int = items.size

    override fun onBindViewHolder(holder: VH, position: Int) {
        val c = items[position]
        val v = holder.b

        v.name.text = c.name
        v.fav.visibility = if (isFav(c)) View.VISIBLE else View.GONE

        // Letra de respaldo (como en la app original) mientras no hay logo o si falla la carga.
        v.letter.text = firstLetter(c.name)
        v.letter.setTextColor(letterColor(c.name))
        v.letter.visibility = View.VISIBLE

        val logo = c.logo
        if (logo.isNullOrEmpty()) {
            Glide.with(v.logo).clear(v.logo)
            v.logo.setImageDrawable(null)
        } else {
            Glide.with(v.logo)
                .load(logo)
                .listener(object : RequestListener<Drawable> {
                    override fun onLoadFailed(
                        e: GlideException?,
                        model: Any?,
                        target: Target<Drawable>?,
                        isFirstResource: Boolean
                    ): Boolean {
                        v.letter.visibility = View.VISIBLE
                        return false
                    }

                    override fun onResourceReady(
                        resource: Drawable?,
                        model: Any?,
                        target: Target<Drawable>?,
                        dataSource: DataSource?,
                        isFirstResource: Boolean
                    ): Boolean {
                        v.letter.visibility = View.GONE
                        return false
                    }
                })
                .into(v.logo)
        }

        v.root.setOnClickListener {
            val p = holder.bindingAdapterPosition
            if (p != RecyclerView.NO_POSITION) onClick(p)
        }
        v.root.setOnLongClickListener {
            val p = holder.bindingAdapterPosition
            if (p != RecyclerView.NO_POSITION) onLongClick(items[p], p)
            true
        }
    }
}

class CategoryAdapter(
    private val onClick: (String) -> Unit
) : RecyclerView.Adapter<CategoryAdapter.VH>() {

    private var items: List<Pair<String, Int>> = emptyList()

    fun submit(list: List<Pair<String, Int>>) {
        items = list
        notifyDataSetChanged()
    }

    class VH(val b: ItemCategoryBinding) : RecyclerView.ViewHolder(b.root)

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH =
        VH(ItemCategoryBinding.inflate(LayoutInflater.from(parent.context), parent, false))

    override fun getItemCount(): Int = items.size

    override fun onBindViewHolder(holder: VH, position: Int) {
        val (group, count) = items[position]
        holder.b.name.text = group
        holder.b.count.text = holder.b.root.context.getString(R.string.channels_count, count)
        holder.b.root.setOnClickListener { onClick(group) }
    }
}
