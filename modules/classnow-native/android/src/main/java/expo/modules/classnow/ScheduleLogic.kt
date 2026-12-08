package expo.modules.classnow

internal data class Slot(val id:String,val subject:String,val faculty:String,val start:Long,val end:Long,val type:String)
internal data class Decision(val active:Slot?,val visible:Slot?,val nextWake:Long?)
internal object ScheduleLogic {
    fun decide(slots:List<Slot>,now:Long,snoozeUntil:Long,dismissed:String?):Decision {
        val classes=slots.filter{it.type in setOf("CLASS","VIVA","INTERVIEW") && it.end>it.start}.sortedBy{it.start}
        val active=classes.firstOrNull{now>=it.start && now<it.end}
        val visible=active?.takeIf{now>=snoozeUntil&&it.id!=dismissed}
        val next=(classes.flatMap{listOf(it.start,it.end)}+listOf(snoozeUntil)).filter{it>now}.minOrNull()
        return Decision(active,visible,next)
    }
}
