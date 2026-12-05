from django.urls import path

from learning import views

urlpatterns = [
    path("courses/", views.courses, name="learning-courses"),
    path("courses/<int:course_id>/", views.course_detail, name="learning-course-detail"),
    path("courses/<int:course_id>/enrollment/", views.enrollment, name="learning-enrollment"),
    path("courses/<int:course_id>/lessons/", views.create_lesson, name="learning-lesson-create"),
    path("courses/<int:course_id>/analytics/", views.course_analytics, name="learning-course-analytics"),
    path("courses/<int:course_id>/live/", views.course_live, name="learning-course-live"),
    path("lessons/<int:lesson_id>/", views.lesson_detail, name="learning-lesson-detail"),
    path("lessons/<int:lesson_id>/video/", views.lesson_video, name="learning-lesson-video"),
    path("lessons/<int:lesson_id>/questions/", views.create_question, name="learning-question-create"),
    path("lessons/<int:lesson_id>/analytics/", views.lesson_analytics, name="learning-lesson-analytics"),
    path("questions/<int:question_id>/", views.question_detail, name="learning-question-detail"),
    path("sessions/", views.start_session, name="learning-session-start"),
    path("sessions/mine/", views.my_sessions, name="learning-my-sessions"),
    path("sessions/<uuid:session_id>/", views.session_detail, name="learning-session-detail"),
    path("sessions/<uuid:session_id>/calibration/", views.session_calibration, name="learning-session-calibration"),
    path("sessions/<uuid:session_id>/samples/", views.session_samples, name="learning-session-samples"),
    path("sessions/<uuid:session_id>/interventions/", views.create_intervention, name="learning-intervention-create"),
    path("sessions/<uuid:session_id>/self-reports/", views.create_self_report, name="learning-self-report"),
    path("sessions/<uuid:session_id>/end/", views.session_end, name="learning-session-end"),
    path("interventions/<int:intervention_id>/resolve/", views.resolve_intervention, name="learning-intervention-resolve"),
    path("interventions/<int:intervention_id>/answer/", views.answer_intervention, name="learning-intervention-answer"),
    path("me/progress/", views.my_progress, name="learning-my-progress"),
    path("me/data/", views.my_data, name="learning-my-data"),
]
