package expo.modules.classnow

internal data class Slot(val id:String,val subject:String,val faculty:String,val start:Long,val end:Long,val type:String,val room:String="")
/**
 * [active] is the class running now. [visible] is what the notification shows: the running
 * class, or, between classes, the next one when it starts within [UPCOMING_WINDOW_MS].
 * [upcoming] is true when [visible] has not started yet.
 */
internal data class Decision(val active:Slot?,val visible:Slot?,val nextWake:Long?,val upcoming:Boolean=false)
internal object ScheduleLogic {
    const val UPCOMING_WINDOW_MS=90*60_000L
    fun decide(slots:List<Slot>,now:Long,snoozeUntil:Long,dismissed:String?):Decision {
        val classes=slots.filter{it.type in setOf("CLASS","VIVA","INTERVIEW") && it.end>it.start}.sortedBy{it.start}
        val active=classes.firstOrNull{now>=it.start && now<it.end}
        val soon=if(active==null) classes.firstOrNull{it.start>now && it.start-now<=UPCOMING_WINDOW_MS} else null
        val shown=active ?: soon
        val visible=shown?.takeIf{now>=snoozeUntil&&it.id!=dismissed}
        val next=(classes.flatMap{listOf(it.start-UPCOMING_WINDOW_MS,it.start,it.end)}+listOf(snoozeUntil)).filter{it>now}.minOrNull()
        return Decision(active,visible,next,upcoming=visible!=null && active==null)
    }
}
