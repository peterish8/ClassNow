package expo.modules.classnow

import android.Manifest
import android.app.*
import android.content.*
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject
import java.time.*
import java.time.format.DateTimeFormatter
import java.util.Locale

internal object Scheduler {
    const val ALARM="expo.modules.classnow.ALARM"
    const val SNOOZE="expo.modules.classnow.SNOOZE"
    const val DISMISS="expo.modules.classnow.DISMISS"
    private const val CHANNEL="ongoing_class_v1"
    private const val ID=1901
    /** The app's "now" mint, so the notification header matches the Now card. */
    private const val ACCENT=0xFF4C8DFF.toInt()
    private fun prefs(c:Context)=c.getSharedPreferences("classnow_v1",Context.MODE_PRIVATE)
    private fun alarms(c:Context)=c.getSystemService(AlarmManager::class.java)
    private fun nm(c:Context)=c.getSystemService(NotificationManager::class.java)
    fun load(c:Context)=prefs(c).getString("schedule", "") ?: ""
    fun dictionary(c:Context)=prefs(c).getString("dictionary", "") ?: ""
    fun setDictionary(c:Context,json:String){prefs(c).edit().putString("dictionary",json).apply()}
    fun theme(c:Context)=prefs(c).getString("theme_mode","dark") ?: "dark"
    fun setTheme(c:Context,theme:String){prefs(c).edit().putString("theme_mode",theme).apply()}
    /** Small boolean preferences owned by the JS settings screen (see [FLAGS]). */
    val FLAGS=setOf("cloud_enabled","cloud_hint_shown")
    fun flag(c:Context,key:String)=key in FLAGS && prefs(c).getBoolean(key,false)
    fun setFlag(c:Context,key:String,value:Boolean){require(key in FLAGS){"Unknown setting."};prefs(c).edit().putBoolean(key,value).apply()}
    fun nano(c:Context)=prefs(c).getBoolean("nano_enabled",true)
    fun setNano(c:Context,enabled:Boolean){prefs(c).edit().putBoolean("nano_enabled",enabled).apply()}
    fun enabled(c:Context)=prefs(c).getBoolean("enabled",true)
    fun exact(c:Context)=Build.VERSION.SDK_INT<31 || alarms(c).canScheduleExactAlarms()
    fun notifications(c:Context)=NotificationManagerCompat.from(c).areNotificationsEnabled() && (Build.VERSION.SDK_INT<33 || c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)==PackageManager.PERMISSION_GRANTED) && (nm(c).getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE)
    private fun slots(json: String): List<Slot> {
        if (json.isBlank()) return emptyList()
        val list = JSONObject(json).getJSONArray("events")
        val zone = ZoneId.systemDefault()
        return (0 until list.length()).map { index ->
            val e = list.getJSONObject(index)
            val date = LocalDate.parse(e.getString("date"))
            fun time(s: String): Long = date.atTime(LocalTime.parse(s)).atZone(zone).toInstant().toEpochMilli()
            Slot(e.getString("id"), e.getString("subject"), e.optString("faculty"), time(e.getString("start")), time(e.getString("end")), e.getString("type"), e.optString("room"))
        }
    }
    private fun pending(c:Context,action:String,request:Int,slot:String?=null)=PendingIntent.getBroadcast(c,request,Intent(c,ScheduleReceiver::class.java).setAction(action).apply{if(slot!=null)putExtra("slot",slot)},PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    @Synchronized fun save(c:Context,json:String){val list=slots(json);require(list.all{it.start<it.end});require(prefs(c).edit().putString("schedule",json).remove("snooze").remove("dismissed").commit());refresh(c)}
    @Synchronized fun setEnabled(c:Context,enabled:Boolean){prefs(c).edit().putBoolean("enabled",enabled).remove("snooze").remove("dismissed").commit();refresh(c)}
    @Synchronized fun snooze(c:Context){prefs(c).edit().putLong("snooze",System.currentTimeMillis()+600_000).commit();refresh(c)}
    @Synchronized fun dismiss(c:Context,slot:String?){if(slot!=null)prefs(c).edit().putString("dismissed",slot).commit();refresh(c)}
    @Synchronized fun clear(c:Context){prefs(c).edit().remove("schedule").remove("snooze").remove("dismissed").commit();refresh(c)}
    fun status(c:Context)=JSONObject().put("notifications",notifications(c)).put("exact",exact(c)).put("enabled",enabled(c)).put("snoozeUntil",prefs(c).getLong("snooze",0)).toString()
    @Synchronized fun refresh(c:Context){
        val alarm=pending(c,ALARM,1);alarms(c).cancel(alarm)
        nm(c).createNotificationChannel(NotificationChannel(CHANNEL,"Current class",NotificationManager.IMPORTANCE_LOW).apply{description="Silent timetable updates";setSound(null,null);enableVibration(false);setShowBadge(false)})
        if(!enabled(c)){nm(c).cancel(ID);return}
        val now=System.currentTimeMillis();val p=prefs(c)
        val decision=ScheduleLogic.decide(runCatching{slots(load(c))}.getOrDefault(emptyList()),now,p.getLong("snooze",0),p.getString("dismissed",null))
        val active=decision.visible
        if(active==null||!notifications(c))nm(c).cancel(ID) else {
            val fmt=DateTimeFormatter.ofPattern("h:mm a",Locale.getDefault());val end=Instant.ofEpochMilli(active.end).atZone(ZoneId.systemDefault()).format(fmt)
            val launch=c.packageManager.getLaunchIntentForPackage(c.packageName)?.let{PendingIntent.getActivity(c,3,it,PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)}
            val upcoming=decision.upcoming
            val zone=ZoneId.systemDefault()
            val start=Instant.ofEpochMilli(active.start).atZone(zone).format(fmt)
            val all=runCatching{slots(load(c))}.getOrDefault(emptyList())
            val following=all.filter{it.type in setOf("CLASS","VIVA","INTERVIEW") && it.start>=active.end && it.start-active.end<12*3_600_000L}.minByOrNull{it.start}
            val place=listOf(active.faculty.takeIf{it.isNotBlank()},active.room.takeIf{it.isNotBlank()}).filterNotNull()
            val body=(place+(if(upcoming)"starts at $start" else "until $end")).joinToString(" · ")
            val nextLine=if(upcoming) "$start – $end" else following?.let{"Next · ${it.subject} at ${Instant.ofEpochMilli(it.start).atZone(zone).format(fmt)}"}
            val expanded=listOfNotNull(body,nextLine).joinToString("\n")
            val countTo=if(upcoming) active.start else active.end
            val builder=NotificationCompat.Builder(c,CHANNEL).setSmallIcon(R.drawable.classnow_notification).setColor(ACCENT).setSubText(if(upcoming)"Up next" else "In class").setContentTitle(active.subject).setContentText(body).setStyle(NotificationCompat.BigTextStyle().bigText(expanded)).setOngoing(true).setAutoCancel(false).setSilent(true).setOnlyAlertOnce(true).setCategory(NotificationCompat.CATEGORY_EVENT).setVisibility(NotificationCompat.VISIBILITY_PUBLIC).setShowWhen(true).setWhen(countTo).setUsesChronometer(true).setChronometerCountDown(true).setTimeoutAfter((active.end-now).coerceAtLeast(1)).setDeleteIntent(pending(c,DISMISS,4,active.id)).addAction(0,"Hide for 10 min",pending(c,SNOOZE,2))
            if(launch!=null)builder.setContentIntent(launch)
            try{nm(c).notify(ID,builder.build())}catch(_:SecurityException){}
        }
        decision.nextWake?.let{whenAt->try{if(exact(c))alarms(c).setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,whenAt,alarm)else alarms(c).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,whenAt,alarm)}catch(_:SecurityException){alarms(c).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,whenAt,alarm)}}
    }
}
class ScheduleReceiver:BroadcastReceiver(){override fun onReceive(context:Context,intent:Intent){when(intent.action){Scheduler.SNOOZE->Scheduler.snooze(context);Scheduler.DISMISS->Scheduler.dismiss(context,intent.getStringExtra("slot"));else->Scheduler.refresh(context)}}}
