"use client";

import { Assignments, AssignmentDetail } from "./assignments";
import { CalendarPage } from "./calendar";
import { Courses, CourseDetail } from "./courses";
import { Gradebook } from "./grades";
import { Planner } from "./planner";
import "./academics.css";

export function Academics({ page, id }: { page: string; id?: string }) {
  switch (page) {
    case "courses": return id ? <CourseDetail key={id} id={id} /> : <Courses />;
    case "assignments": return id ? <AssignmentDetail key={id} id={id} /> : <Assignments />;
    case "calendar": return <CalendarPage />;
    case "gradebook": return <Gradebook />;
    case "planner": return <Planner />;
    default: return null;
  }
}
