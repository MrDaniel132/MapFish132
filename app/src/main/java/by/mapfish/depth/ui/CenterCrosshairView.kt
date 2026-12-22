package by.mapfish.depth.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.util.AttributeSet
import android.view.View

/**
 * Non-interactive precision crosshair drawn over the top calibration MapView.
 */
class CenterCrosshairView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null
) : View(context, attrs) {

    private val shadowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(180, 0, 0, 0)
        strokeWidth = 7f
        style = Paint.Style.STROKE
    }

    private val linePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#FF5252")
        strokeWidth = 3.5f
        style = Paint.Style.STROKE
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val cx = width / 2f
        val cy = height / 2f
        val arm = 36f
        val gap = 8f

        canvas.drawLine(cx - arm, cy, cx - gap, cy, shadowPaint)
        canvas.drawLine(cx + gap, cy, cx + arm, cy, shadowPaint)
        canvas.drawLine(cx, cy - arm, cx, cy - gap, shadowPaint)
        canvas.drawLine(cx, cy + gap, cx, cy + arm, shadowPaint)
        canvas.drawCircle(cx, cy, 20f, shadowPaint)

        canvas.drawLine(cx - arm, cy, cx - gap, cy, linePaint)
        canvas.drawLine(cx + gap, cy, cx + arm, cy, linePaint)
        canvas.drawLine(cx, cy - arm, cx, cy - gap, linePaint)
        canvas.drawLine(cx, cy + gap, cx, cy + arm, linePaint)
        canvas.drawCircle(cx, cy, 20f, linePaint)
    }
}
