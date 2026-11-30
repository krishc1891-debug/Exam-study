# Exam Study Planner

A local web app for tracking exams and planning study sessions. Python serves the HTML, CSS, and JavaScript frontend and stores exams and tasks in SQLite.

## Run in VS Code

1. Open the `exam-study-planner` folder in VS Code.
2. Open **Terminal → New Terminal**.
3. Run `python3 app.py` on macOS or Linux, or `py app.py` on Windows. Use Python 3.10 or newer. No packages are required.
4. Open [http://127.0.0.1:8000](http://127.0.0.1:8000). Press Ctrl+C in the terminal to stop the server.

With the VS Code Python and Python Debugger extensions installed, you can also press **F5** and choose **Run Study Planner**. If port 8000 is busy, run `python3 app.py --port 8001` (or `py app.py --port 8001`) and open port 8001 in your browser.

## Use the planner

- **Add exam** to set a course, exam name, and exam date.
- **Add task** to schedule a topic, time estimate, and priority for an exam.
- Select a day on the dashboard to see the tasks scheduled for that date. Use **All dates** to clear that filter.
- Check off tasks to update each exam’s progress. Use the edit action to change or delete an item.
- Click **Try sample plan** on an empty dashboard to explore with editable example courses and tasks.

The app creates `planner.db` beside `app.py` the first time it starts. It keeps your data when you restart. To back up or move your planner, stop the server and copy that database file with the project.
