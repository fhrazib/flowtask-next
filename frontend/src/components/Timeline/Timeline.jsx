'use client';

import { useTaskStore } from '../../store/taskStore';

const PRIORITY_BORDER = {
  LOW: '#44445a', MEDIUM: '#22d3ee', HIGH: '#7c6aff', URGENT: '#f43f5e',
};

const formatHour = (h) => {
  const period = h >= 12 ? 'PM' : 'AM';
  const display = h > 12 ? h - 12 : h === 0 ? 12 : h;
  return `${display}:00 ${period}`;
};

const toTop = (ts, gridStart) => {
  const d = new Date(ts);
  return (d.getHours() + d.getMinutes() / 60 - gridStart) * 60;
};

const toHeight = (start, end) => Math.max(((end - start) / 3600000) * 60, 24);

function TaskBlock({ task, gridStart, onClick }) {
  const top = toTop(task.startTime, gridStart);
  const height = toHeight(task.startTime, task.endTime);
  const borderColor = PRIORITY_BORDER[task.priority] || '#44445a';

  return (
    <div
      onClick={() => onClick(task.id)}
      className="absolute left-20 right-4 rounded-md bg-[#1a1a24] border border-[#24242f]
        border-l-2 px-3 py-1.5 cursor-pointer hover:bg-[#24242f] transition-colors"
      style={{ top, height, borderLeftColor: borderColor }}
    >
      <div className="flex items-start justify-between gap-2 h-full overflow-hidden">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-[#e8e8f0] truncate leading-tight">{task.title}</p>
          {height > 40 && task.description && (
            <p className="text-xs text-[#8888aa] mt-0.5 truncate">{task.description}</p>
          )}
        </div>
        {task.area && (
          <span
            className="text-[10px] font-mono px-1.5 py-0.5 rounded flex-shrink-0"
            style={{ backgroundColor: task.area.color + '22', color: task.area.color }}
          >
            {task.area.name}
          </span>
        )}
      </div>
    </div>
  );
}

export default function Timeline() {
  const { timeGridStart, timeGridEnd, currentDate, selectTask, getTasksForDate } = useTaskStore();
  const tasks = getTasksForDate(currentDate);
  const hours = Array.from({ length: timeGridEnd - timeGridStart }, (_, i) => timeGridStart + i);
  const now = new Date();
  const nowTop = toTop(now, timeGridStart);
  const nowVisible = now.getHours() >= timeGridStart && now.getHours() < timeGridEnd;

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-3 border-b border-[#1a1a24]">
        <div>
          <h2 className="text-base font-semibold text-[#e8e8f0]">
            {currentDate.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
          </h2>
          <p className="text-xs text-[#8888aa] font-mono mt-0.5">
            {tasks.length} task{tasks.length !== 1 ? 's' : ''} scheduled
          </p>
        </div>
        <span className="text-xs text-[#44445a] font-mono">
          {now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
        </span>
      </div>

      {/* Scrollable grid */}
      <div className="flex-1 overflow-y-auto">
        <div className="relative" style={{ height: `${hours.length * 60}px` }}>
          {/* Hour lines */}
          {hours.map(hour => (
            <div key={hour} className="time-slot" style={{ position: 'absolute', left: 0, right: 0, top: `${(hour - timeGridStart) * 60}px` }}>
              <span className="time-label">{formatHour(hour)}</span>
            </div>
          ))}

          {/* Now line */}
          {nowVisible && (
            <div className="absolute left-0 right-0 flex items-center pointer-events-none z-10" style={{ top: `${nowTop}px` }}>
              <div className="w-16 flex justify-end pr-2">
                <div className="w-2 h-2 rounded-full bg-[#f43f5e]" />
              </div>
              <div className="flex-1 h-px bg-[#f43f5e] opacity-60" />
            </div>
          )}

          {/* Tasks */}
          {tasks.map(task => (
            <TaskBlock key={task.id} task={task} gridStart={timeGridStart} onClick={selectTask} />
          ))}
        </div>
      </div>
    </div>
  );
}
