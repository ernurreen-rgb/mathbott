export type Locale = "kk" | "ru";

export interface Messages {
  brand: string;
  nav: {
    home: string;
    modules: string;
    exams: string;
    mastery: string;
    review: string;
    profile: string;
  };
  auth: {
    signInGoogle: string;
    signOut: string;
    signInPromptTitle: string;
    signInPromptBody: string;
    guestBanner: string;
  };
  common: {
    loading: string;
    retry: string;
    save: string;
    saving: string;
    saved: string;
    cancel: string;
    submit: string;
    check: string;
    next: string;
    prev: string;
    back: string;
    correct: string;
    incorrect: string;
    solution: string;
    reportError: string;
    reportPlaceholder: string;
    reportSent: string;
    emptyState: string;
    tasksCount: string;
    pointsShort: string;
  };
  dashboard: {
    welcome: string;
    subtitle: string;
    streakLabel: string;
    solvedLabel: string;
    masteryLabel: string;
    dueReviewLabel: string;
    examsDoneLabel: string;
    startReviewCta: string;
    continueLearningCta: string;
    takeExamCta: string;
    weakTopicsTitle: string;
    weakTopicsEmpty: string;
    openMasteryMap: string;
  };
  modules: {
    title: string;
    subtitle: string;
    sectionsCount: string;
    progress: string;
    lessonLabel: string;
    miniLessonLabel: string;
    completed: string;
    inProgress: string;
    notStarted: string;
    empty: string;
  };
  exams: {
    title: string;
    subtitle: string;
    historyTitle: string;
    allFolders: string;
    startExam: string;
    resumeExam: string;
    bestResult: string;
    draftSaved: string;
    draftSaving: string;
    finishExam: string;
    confirmSubmit: string;
    resultTitle: string;
    scoreLabel: string;
    yourAnswer: string;
    expectedAnswer: string;
    noAnswer: string;
    backToExams: string;
    reviewMistakesCta: string;
    empty: string;
  };
  mastery: {
    title: string;
    subtitle: string;
    allTopics: string;
    weakOnly: string;
    firstTry: string;
    attempts: string;
    weakItems: string;
    notPracticed: string;
    empty: string;
  };
  review: {
    title: string;
    subtitle: string;
    dueNow: string;
    totalActive: string;
    filterAll: string;
    filterLesson: string;
    filterExam: string;
    filterQuiz: string;
    twinBadge: string;
    intervalHours: string;
    intervalDays: string;
    resolvedMessage: string;
    scheduledMessage: string;
    weakMessage: string;
    allCaughtUpTitle: string;
    allCaughtUpBody: string;
  };
  solver: {
    mathPlaceholder: string;
    previewLabel: string;
    writtenOptionHint: string;
    trueLabel: string;
    falseLabel: string;
    selectOption: string;
  };
  profile: {
    title: string;
    email: string;
    nickname: string;
    nicknamePlaceholder: string;
    language: string;
    theme: string;
    light: string;
    dark: string;
    role: string;
    studentRole: string;
  };
}

export const MESSAGES: Record<Locale, Messages> = {
  kk: {
    brand: "QazMath",
    nav: {
      home: "Басты бет",
      modules: "Сабақтар",
      exams: "ҰБТ",
      mastery: "Карта",
      review: "Қателер",
      profile: "Профиль",
    },
    auth: {
      signInGoogle: "Google арқылы кіру",
      signOut: "Шығу",
      signInPromptTitle: "Прогресті сақтау үшін кіріңіз",
      signInPromptBody:
        "ҰБТ нәтижелері, шеберлік картасы және FSRS қайталау кестесі аккаунтыңызда сақталады.",
      guestBanner: "Қонақ режимі — прогресс сақталуы үшін Google арқылы кіріңіз.",
    },
    common: {
      loading: "Жүктелуде...",
      retry: "Қайталау",
      save: "Сақтау",
      saving: "Сақталуда...",
      saved: "Сақталды",
      cancel: "Бас тарту",
      submit: "Жіберу",
      check: "Тексеру",
      next: "Келесі",
      prev: "Алдыңғы",
      back: "Артқа",
      correct: "Дұрыс!",
      incorrect: "Қате, қайта ойланып көріңіз",
      solution: "Шешуі",
      reportError: "Қате туралы хабарлау",
      reportPlaceholder: "Есептегі немесе жауаптағы қатені сипаттаңыз...",
      reportSent: "Хабарлама жіберілді, рахмет!",
      emptyState: "Әзірге деректер жоқ",
      tasksCount: "есеп",
      pointsShort: "ұпай",
    },
    dashboard: {
      welcome: "Сәлем",
      subtitle: "Математика мен ҰБТ-ға жүйелі дайындық",
      streakLabel: "Күн қатарынан",
      solvedLabel: "Шешілген есеп",
      masteryLabel: "Орташа меңгеру",
      dueReviewLabel: "Қайталауға дайын",
      examsDoneLabel: "Тапсырылған ҰБТ",
      startReviewCta: "Қателермен жұмыс",
      continueLearningCta: "Сабақтарды жалғастыру",
      takeExamCta: "ҰБТ нұсқасын тапсыру",
      weakTopicsTitle: "Назар аударатын тақырыптар",
      weakTopicsEmpty: "Әлсіз тақырыптар жоқ — тамаша қарқын!",
      openMasteryMap: "Толық картаны ашу",
    },
    modules: {
      title: "Оқу бағдарламасы",
      subtitle: "Тақырыптар бойынша жүйелі сабақтар мен есептер",
      sectionsCount: "бөлім",
      progress: "Прогресс",
      lessonLabel: "Сабақ",
      miniLessonLabel: "Блок",
      completed: "Орындалды",
      inProgress: "Үрдісте",
      notStarted: "Басталмаған",
      empty: "Модульдер әлі қосылмаған.",
    },
    exams: {
      title: "ҰБТ сынақ нұсқалары",
      subtitle: "Ресми 0/1/2 балдық жүйе, автосақтау және қателерді автоматты жинау",
      historyTitle: "Тапсыру тарихы",
      allFolders: "Барлық бумалар",
      startExam: "Бастау",
      resumeExam: "Жалғастыру",
      bestResult: "Үздік нәтиже",
      draftSaved: "Жоба сақталды",
      draftSaving: "Сақталуда...",
      finishExam: "Аяқтау және тексеру",
      confirmSubmit: "Нұсқаны аяқтап, нәтижені есептейміз бе?",
      resultTitle: "ҰБТ нәтижесі",
      scoreLabel: "Жинаған ұпай",
      yourAnswer: "Сіздің жауабыңыз",
      expectedAnswer: "Дұрыс жауап",
      noAnswer: "Жауап берілмеген",
      backToExams: "Нұсқаларға оралу",
      reviewMistakesCta: "Қателерді пысықтау",
      empty: "Сынақ нұсқалары әзірге жоқ.",
    },
    mastery: {
      title: "Шеберлік картасы",
      subtitle: "Сабақтар, ҰБТ және квиздер бойынша әр тақырыптың нақты меңгерілуі",
      allTopics: "Барлық тақырыптар",
      weakOnly: "Тек әлсіздері (<70%)",
      firstTry: "Бірінші талпыныс",
      attempts: "Талпыныс",
      weakItems: "Әлсіз есеп",
      notPracticed: "Әлі басталмаған",
      empty: "Тақырыптар әзірге жоқ.",
    },
    review: {
      title: "Қателермен жұмыс (FSRS)",
      subtitle: "Сабақтар, ҰБТ және квиздердегі қателерді егіз есептермен интервалды қайталау",
      dueNow: "Қазір қайталау",
      totalActive: "Белсенді кезекте",
      filterAll: "Барлығы",
      filterLesson: "Сабақтар",
      filterExam: "ҰБТ",
      filterQuiz: "Квиздер",
      twinBadge: "Егіз нұсқа",
      intervalHours: "{n} сағаттан",
      intervalDays: "{n} күннен",
      resolvedMessage: "Тақырып бекітілді — кезектен сәтті өтті!",
      scheduledMessage: "Дұрыс! Келесі қайталау {interval} кейін.",
      weakMessage: "Қате — тапсырма {interval} кейін қайта ұсынылады.",
      allCaughtUpTitle: "Бүгінге барлық қателер пысықталды!",
      allCaughtUpBody: "Жаңа сабақ немесе ҰБТ нұсқасын шешіп, біліміңізді шыңдаңыз.",
    },
    solver: {
      mathPlaceholder: "Жауапты енгізіңіз (мысалы: 2\\frac{1}{2}, x>=3, (-\\infty; 5])",
      previewLabel: "Формула көрінісі",
      writtenOptionHint: "Әр дұрыс жауапты бөлек өріске енгізіңіз",
      trueLabel: "Дұрыс (Шын)",
      falseLabel: "Бұрыс (Жалған)",
      selectOption: "Нұсқаны таңдаңыз",
    },
    profile: {
      title: "Профиль және баптаулар",
      email: "Электрондық пошта",
      nickname: "Аты-жөні / лақап ат",
      nicknamePlaceholder: "Атыңызды енгізіңіз",
      language: "Интерфейс тілі",
      theme: "Түс тақырыбы",
      light: "Ашық",
      dark: "Қараңғы",
      role: "Рөлі",
      studentRole: "Оқушы",
    },
  },
  ru: {
    brand: "QazMath",
    nav: {
      home: "Главная",
      modules: "Уроки",
      exams: "ЕНТ",
      mastery: "Карта",
      review: "Ошибки",
      profile: "Профиль",
    },
    auth: {
      signInGoogle: "Войти через Google",
      signOut: "Выйти",
      signInPromptTitle: "Войдите, чтобы сохранять прогресс",
      signInPromptBody:
        "Результаты ЕНТ, Карта мастерства и интервальные повторения FSRS сохраняются в вашем аккаунте.",
      guestBanner: "Гостевой режим — войдите через Google, чтобы сохранять прогресс.",
    },
    common: {
      loading: "Загрузка...",
      retry: "Повторить",
      save: "Сохранить",
      saving: "Сохранение...",
      saved: "Сохранено",
      cancel: "Отмена",
      submit: "Отправить",
      check: "Проверить",
      next: "Далее",
      prev: "Назад",
      back: "Назад",
      correct: "Верно!",
      incorrect: "Неверно, попробуйте ещё раз",
      solution: "Решение",
      reportError: "Сообщить об ошибке",
      reportPlaceholder: "Опишите ошибку в условии или ответе...",
      reportSent: "Сообщение отправлено, спасибо!",
      emptyState: "Пока нет данных",
      tasksCount: "задач",
      pointsShort: "балл.",
    },
    dashboard: {
      welcome: "Привет",
      subtitle: "Системная подготовка к математике и ЕНТ",
      streakLabel: "Дней подряд",
      solvedLabel: "Решено задач",
      masteryLabel: "Среднее мастерство",
      dueReviewLabel: "К повторению",
      examsDoneLabel: "Пройдено ЕНТ",
      startReviewCta: "Работа над ошибками",
      continueLearningCta: "Перейти к урокам",
      takeExamCta: "Пройти вариант ЕНТ",
      weakTopicsTitle: "Темы, требующие внимания",
      weakTopicsEmpty: "Слабых тем нет — отличный темп!",
      openMasteryMap: "Открыть полную карту",
    },
    modules: {
      title: "Учебная программа",
      subtitle: "Пошаговые уроки и практика по всем темам",
      sectionsCount: "разд.",
      progress: "Прогресс",
      lessonLabel: "Урок",
      miniLessonLabel: "Блок",
      completed: "Решено",
      inProgress: "В процессе",
      notStarted: "Не начато",
      empty: "Модули пока не добавлены.",
    },
    exams: {
      title: "Пробные варианты ЕНТ",
      subtitle: "Официальная шкала 0/1/2 балла, автосохранение черновика и перенос ошибок в FSRS",
      historyTitle: "История попыток",
      allFolders: "Все папки",
      startExam: "Начать",
      resumeExam: "Продолжить",
      bestResult: "Лучший результат",
      draftSaved: "Черновик сохранён",
      draftSaving: "Сохранение...",
      finishExam: "Завершить и проверить",
      confirmSubmit: "Завершить вариант и рассчитать баллы?",
      resultTitle: "Результат ЕНТ",
      scoreLabel: "Набрано баллов",
      yourAnswer: "Ваш ответ",
      expectedAnswer: "Правильный ответ",
      noAnswer: "Нет ответа",
      backToExams: "К списку вариантов",
      reviewMistakesCta: "Разобрать ошибки",
      empty: "Пробные варианты пока не добавлены.",
    },
    mastery: {
      title: "Карта мастерства",
      subtitle: "Точный уровень владения каждой темой по урокам, ЕНТ и квизам",
      allTopics: "Все темы",
      weakOnly: "Только слабые (<70%)",
      firstTry: "С первой попытки",
      attempts: "Попыток",
      weakItems: "Слабых задач",
      notPracticed: "Не практиковалось",
      empty: "Темы пока не добавлены.",
    },
    review: {
      title: "Работа над ошибками (FSRS)",
      subtitle: "Единая очередь ошибок из уроков, ЕНТ и квизов с отработкой на задачах-близнецах",
      dueNow: "Повторить сейчас",
      totalActive: "Всего в очереди",
      filterAll: "Все",
      filterLesson: "Уроки",
      filterExam: "ЕНТ",
      filterQuiz: "Квизы",
      twinBadge: "Близнец",
      intervalHours: "{n} ч",
      intervalDays: "{n} дн.",
      resolvedMessage: "Закреплено — задача успешно прошла интервальное повторение!",
      scheduledMessage: "Верно! Следующее повторение через {interval}.",
      weakMessage: "Ошибка — вернём эту задачу через {interval}.",
      allCaughtUpTitle: "На сегодня все ошибки разобраны!",
      allCaughtUpBody: "Переходите к новым урокам или пробному варианту ЕНТ.",
    },
    solver: {
      mathPlaceholder: "Введите ответ (например: 2\\frac{1}{2}, x>=3, (-\\infty; 5])",
      previewLabel: "Предпросмотр формулы",
      writtenOptionHint: "Введите каждый верный ответ в отдельное поле",
      trueLabel: "Верно",
      falseLabel: "Неверно",
      selectOption: "Выберите вариант",
    },
    profile: {
      title: "Профиль и настройки",
      email: "Электронная почта",
      nickname: "Имя / никнейм",
      nicknamePlaceholder: "Введите имя",
      language: "Язык интерфейса",
      theme: "Тема оформления",
      light: "Светлая",
      dark: "Тёмная",
      role: "Роль",
      studentRole: "Ученик",
    },
  },
};
