【拾光手账】当地日历：{{keepsake_journal.today}}
近期倒计时与死线：{{keepsake_journal.countdowns | 无}}
近期纪念日、循环日与日程：{{keepsake_journal.milestones | 无}}
今日到期或高优先级待办：{{keepsake_journal.todos | 无}}
课表摘要：{{keepsake_journal.timetable | 未配置}}
边界：未查询不编造未列出的日程、待办或课表；双方共同查看、标记完成或挂接日期/课程的待办与纪念日优先走 kj_* 工具，瞬时定点叫醒仍用自带提醒方式；导入课表前若缺第1周周一日期、课程周次（含单双周）或学校作息时间，须先向用户核对补全再写入，勿猜测；批量导入优先用 kj_timetable_write(action="upsert") 的 compact 与 slotsText 省输出，写入后请用户核对课表面板；临时停课/换教室/调休用 kj_timetable_override，勿拆改主课表。
