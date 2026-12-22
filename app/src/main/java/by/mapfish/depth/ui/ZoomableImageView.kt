package by.mapfish.depth.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.PointF
import android.util.AttributeSet
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import kotlin.math.max
import kotlin.math.min

/**
 * Interactive zoomable/pannable image view with a fixed precision center crosshair
 * and numbered control point markers for georeferencing depth maps.
 */
class ZoomableImageView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null
) : View(context, attrs) {

    private var bitmap: Bitmap? = null
    private val imageMatrix = Matrix()
    private val inverseMatrix = Matrix()
    private val matrixValues = FloatArray(9)

    private var minScale = 0.2f
    private var maxScale = 12f
    private var currentScale = 1f
    private var initialized = false

    private val controlMarkers = mutableListOf<PointF>() // normalized 0..1

    private val bitmapPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val crosshairPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#00E5FF")
        strokeWidth = 3.5f
        style = Paint.Style.STROKE
    }
    private val crosshairShadowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(180, 0, 0, 0)
        strokeWidth = 7f
        style = Paint.Style.STROKE
    }
    private val pinFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#F59E0B")
        style = Paint.Style.FILL
    }
    private val pinStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        strokeWidth = 3f
        style = Paint.Style.STROKE
    }
    private val pinTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.BLACK
        textSize = 28f
        textAlign = Paint.Align.CENTER
        isFakeBoldText = true
    }

    private var lastTouchX = 0f
    private var lastTouchY = 0f
    private var isDragging = false

    private val scaleDetector = ScaleGestureDetector(
        context,
        object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
            override fun onScale(detector: ScaleGestureDetector): Boolean {
                val factor = detector.scaleFactor
                val nextScale = (currentScale * factor).coerceIn(minScale, maxScale)
                val applied = nextScale / currentScale
                currentScale = nextScale
                imageMatrix.postScale(applied, applied, detector.focusX, detector.focusY)
                invalidate()
                return true
            }
        }
    )

    private val gestureDetector = GestureDetector(
        context,
        object : GestureDetector.SimpleOnGestureListener() {
            override fun onDoubleTap(e: MotionEvent): Boolean {
                fitImageToView()
                return true
            }
        }
    )

    fun setImageBitmap(bmp: Bitmap?) {
        bitmap = bmp
        initialized = false
        fitImageToView()
        invalidate()
    }

    fun setControlMarkers(normPoints: List<PointF>) {
        controlMarkers.clear()
        controlMarkers.addAll(normPoints)
        invalidate()
    }

    fun getCenterNormalizedPoint(): PointF? {
        val bmp = bitmap ?: return null
        if (width == 0 || height == 0) return null
        if (!imageMatrix.invert(inverseMatrix)) return null

        val pts = floatArrayOf(width / 2f, height / 2f)
        inverseMatrix.mapPoints(pts)
        val nx = (pts[0] / bmp.width.toFloat()).coerceIn(0f, 1f)
        val ny = (pts[1] / bmp.height.toFloat()).coerceIn(0f, 1f)
        return PointF(nx, ny)
    }

    fun fitImageToView() {
        val bmp = bitmap ?: return
        if (width <= 0 || height <= 0) return

        val scaleX = width.toFloat() / bmp.width.toFloat()
        val scaleY = height.toFloat() / bmp.height.toFloat()
        val fitScale = min(scaleX, scaleY) * 0.95f
        minScale = fitScale * 0.4f
        maxScale = max(fitScale * 12f, 6f)
        currentScale = fitScale

        val dx = (width - bmp.width * fitScale) / 2f
        val dy = (height - bmp.height * fitScale) / 2f

        imageMatrix.reset()
        imageMatrix.postScale(fitScale, fitScale)
        imageMatrix.postTranslate(dx, dy)
        initialized = true
        invalidate()
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        if (!initialized) {
            fitImageToView()
        }
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        scaleDetector.onTouchEvent(event)
        gestureDetector.onTouchEvent(event)

        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                lastTouchX = event.x
                lastTouchY = event.y
                isDragging = true
            }
            MotionEvent.ACTION_MOVE -> {
                if (isDragging && !scaleDetector.isInProgress && event.pointerCount == 1) {
                    val dx = event.x - lastTouchX
                    val dy = event.y - lastTouchY
                    imageMatrix.postTranslate(dx, dy)
                    lastTouchX = event.x
                    lastTouchY = event.y
                    invalidate()
                }
            }
            MotionEvent.ACTION_POINTER_UP -> {
                isDragging = false
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                isDragging = false
            }
        }
        return true
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        canvas.drawColor(Color.parseColor("#0D131F"))

        val bmp = bitmap
        if (bmp != null && !bmp.isRecycled) {
            canvas.drawBitmap(bmp, imageMatrix, bitmapPaint)

            val pt = FloatArray(2)
            controlMarkers.forEachIndexed { index, norm ->
                pt[0] = norm.x * bmp.width
                pt[1] = norm.y * bmp.height
                imageMatrix.mapPoints(pt)
                canvas.drawCircle(pt[0], pt[1], 18f, pinFillPaint)
                canvas.drawCircle(pt[0], pt[1], 18f, pinStrokePaint)
                canvas.drawText("${index + 1}", pt[0], pt[1] + 10f, pinTextPaint)
            }
        }

        // Fixed precision center crosshair.
        val cx = width / 2f
        val cy = height / 2f
        val arm = 36f
        val gap = 8f
        canvas.drawLine(cx - arm, cy, cx - gap, cy, crosshairShadowPaint)
        canvas.drawLine(cx + gap, cy, cx + arm, cy, crosshairShadowPaint)
        canvas.drawLine(cx, cy - arm, cx, cy - gap, crosshairShadowPaint)
        canvas.drawLine(cx, cy + gap, cx, cy + arm, crosshairShadowPaint)
        canvas.drawCircle(cx, cy, 20f, crosshairShadowPaint)

        canvas.drawLine(cx - arm, cy, cx - gap, cy, crosshairPaint)
        canvas.drawLine(cx + gap, cy, cx + arm, cy, crosshairPaint)
        canvas.drawLine(cx, cy - arm, cx, cy - gap, crosshairPaint)
        canvas.drawLine(cx, cy + gap, cx, cy + arm, crosshairPaint)
        canvas.drawCircle(cx, cy, 20f, crosshairPaint)
    }
}
