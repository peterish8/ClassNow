package expo.modules.classnow
import javax.imageio.ImageIO
import java.io.File

fun main() {
    val image = ImageIO.read(File("tests/timetable.png"))
    val grid = GridDetector.detect(image.getRGB(0,0,image.width,image.height,null,0,image.width),image.width,image.height)
    check(grid.xs.size==9 && grid.ys.size==12)
    check(grid.boxes.any{it.row==6&&it.col==1&&it.colEnd==6}) // lunch
    check(grid.boxes.any{it.row==7&&it.col==1&&it.rowEnd==9}) // Monday double period
    check(grid.boxes.any{it.row==2&&it.col==6&&it.rowEnd==11}) // revision
    check(grid.boxes.any{it.row==2&&it.col==7&&it.rowEnd==11}) // off
    check(grid.boxes.any{it.row==10&&it.col==3&&it.colEnd==6}) // mock interviews
    println("PASS: actual timetable image grid / 5 merged-cell cases")
    val a=Slot("a","DSA","Sir",1000,2000,"CLASS")
    val b=Slot("b","Lunch","",2000,3000,"BREAK")
    val c=Slot("c","Viva","",3000,4000,"VIVA")
    val d=Slot("d","Full Stack","",4000,5000,"CLASS")
    val slots=listOf(a,b,c,d)
    fun at(now:Long,snooze:Long=0,dismissed:String?=null)=ScheduleLogic.decide(slots,now,snooze,dismissed)
    check(at(900).visible==null && at(900).nextWake==1000L)
    check(at(1000).visible==a)
    check(at(1500,1800).visible==null && at(1500,1800).nextWake==1800L)
    check(at(1800,1800).visible==a)
    check(at(2000).visible==null && at(2000).nextWake==3000L)
    check(at(2100,2500).visible==null)
    check(at(3000,3500).visible==null)
    check(at(3500,3500).visible==c)
    check(at(1500,dismissed="a").visible==null)
    check(at(3000,dismissed="a").visible==c)
    check(at(4000).visible==d)
    check(at(5000).visible==null && at(5000).nextWake==null)
    println("PASS: 12 scheduler cases (boundaries, gap, snooze, dismissal, back-to-back, end of week)")
}
