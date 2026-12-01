-- Preserve existing rubric ids, historic materials and customized channel layouts.
ALTER TABLE editorial_rubrics ADD COLUMN details jsonb NOT NULL DEFAULT '{}';
INSERT INTO editorial_rubrics(id,org_id,source_name,name,signature)
SELECT gen_random_uuid(),org_id,name,name,'' FROM (VALUES
('parks','Новости учреждения'),
('parks','Природоохранная деятельность'),
('parks','Охрана ООПТ'),
('parks','Природа Херсонщины'),
('parks','Красная книга'),
('parks','Знакомство с ООПТ'),
('parks','Научные исследования'),
('parks','Экологический мониторинг'),
('parks','Экологическое просвещение'),
('parks','Экологический корпус «Друзья ООПТ»'),
('parks','Фотоловушки'),
('parks','Полевой дневник'),
('parks','Люди природы'),
('parks','Экосоветы'),
('parks','Миф или факт'),
('parks','Экологические загадки'),
('parks','Экогороскоп на выходные'),
('parks','Фото подписчиков'),
('parks','Экологические акции'),
('parks','Экологический туризм'),
('parks','Экологический календарь'),
('parks','Вопрос специалисту'),
('parks','Партнёрство'),
('parks','Анонсы мероприятий'),
('parks','Официальные сообщения'),
('parks','Предупреждения'),
('parks','Поздравления'),
('parks','Итоги работы'),
('ministry','Новости министерства'),
('ministry','Государственная экологическая политика'),
('ministry','Новости подведомственных учреждений'),
('ministry','Законодательство и правовые разъяснения'),
('ministry','Государственные услуги'),
('ministry','Федеральные и региональные проекты'),
('ministry','Национальный проект «Экологическое благополучие»'),
('ministry','Охрана окружающей среды'),
('ministry','Особо охраняемые природные территории'),
('ministry','Лесное хозяйство'),
('ministry','Водные ресурсы'),
('ministry','Недропользование'),
('ministry','Рыболовство'),
('ministry','Обращение с отходами'),
('ministry','Охрана животного мира'),
('ministry','Дом для друга'),
('ministry','Экологическое просвещение'),
('ministry','Экологические акции'),
('ministry','Межведомственное взаимодействие'),
('ministry','Экологический календарь'),
('ministry','Вопрос специалисту'),
('ministry','Анонсы мероприятий'),
('ministry','Официальные сообщения'),
('ministry','Предупреждения'),
('ministry','Поздравления'),
('ministry','Итоги работы')
) entries(org_id,name) ON CONFLICT(org_id,name) DO NOTHING;

CREATE TABLE editorial_structures(title text PRIMARY KEY, sections text[] NOT NULL);
INSERT INTO editorial_structures(title,sections) VALUES
('Новость о мероприятии', ARRAY['Заголовок','Событие','Участники','Выполненные действия','Результат','Значение мероприятия']),
('Научно-популярная публикация', ARRAY['Интересный заголовок или вопрос','Необычный факт','Научное объяснение','Региональный контекст','Природоохранное значение']),
('Красная книга', ARRAY['Название вида','Особенности','Среда обитания','Охранный статус','Угрозы','Меры сохранения']),
('Знакомство с ООПТ', ARRAY['Название территории','Особенности','Природная ценность','Охраняемые объекты','Правила посещения']),
('Экологический совет', ARRAY['Проблема','Объяснение','Конкретные действия','Практическая польза']),
('Итоги деятельности', ARRAY['Задача','Выполненные мероприятия','Подтверждённые показатели','Достигнутые результаты','Дальнейшие планы']),
('Анонс мероприятия', ARRAY['Название','Цель','Дата и время','Место','Условия участия','Регистрация','Контакты']),
('Правовое разъяснение', ARRAY['Суть изменения','Правовое основание','Дата вступления в силу','Кого касается','Порядок действий','Официальный источник']),
('Новости подведомственных учреждений', ARRAY['Учреждение','Событие','Результаты','Значение для отрасли','Роль министерства при наличии подтверждённых сведений']),
('Друзья ООПТ', ARRAY['Событие','Участники','Образовательная или природоохранная задача','Практическая деятельность','Результат']),
('Экологическая загадка', ARRAY['Изображение','Вопрос','Подсказка','Варианты ответа','Связанная публикация с объяснением']),
('Экогороскоп', ARRAY['Период','Вступление','Развлекательные экологические рекомендации для 12 знаков зодиака','Заключение']),
('Дом для друга', ARRAY['Имя животного','История','Особенности','Подтверждённые сведения о здоровье','Условия передачи','Контакт для связи']),
('Экологический календарь', ARRAY['Дата','История и значение','Связь с регионом','Практическая рекомендация']),
('Официальное сообщение', ARRAY['Подтверждённое событие','Обстоятельства','Разъяснение','Порядок действий','Официальные контакты']),
('Предупреждение', ARRAY['Угроза','Территория и период действия','Ограничения','Рекомендации','Источник информации']),
('Поздравление', ARRAY['Повод','Значение даты','Обращение','Пожелания']),
('Государственная услуга', ARRAY['Описание услуги','Получатели','Необходимые документы','Порядок обращения','Сроки','Официальный источник']);

CREATE TABLE editorial_settings (
  org_id text NOT NULL REFERENCES organizations,
  kind text NOT NULL CHECK(kind IN ('profile','channel','layer','setup')),
  scope text NOT NULL,
  revision integer NOT NULL,
  value jsonb NOT NULL,
  changed_by uuid NOT NULL REFERENCES users,
  changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org_id,kind,scope,revision)
);
CREATE TABLE workspace_editorial_rules (
  revision integer PRIMARY KEY, value jsonb NOT NULL, changed_by uuid NOT NULL REFERENCES users,
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE material_text_editions (
  material_id uuid NOT NULL REFERENCES materials ON DELETE CASCADE,
  org_id text NOT NULL REFERENCES organizations,
  revision integer NOT NULL, snapshot jsonb NOT NULL, saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(material_id,revision)
);
CREATE FUNCTION capture_editorial_text() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO material_text_editions(material_id,org_id,revision,snapshot)
    VALUES(NEW.id,NEW.org_id,NEW.revision,jsonb_build_object('title',NEW.title,'body',NEW.body,
       'versions',COALESCE(NEW.content->'versions','{}'),'hashtags',COALESCE(NEW.content->>'hashtags','')));
  RETURN NEW;
END $$;
CREATE TRIGGER capture_editorial_text AFTER INSERT OR UPDATE OF revision ON materials
  FOR EACH ROW WHEN (NEW.revision IS NOT NULL) EXECUTE FUNCTION capture_editorial_text();
INSERT INTO material_text_editions(material_id,org_id,revision,snapshot)
 SELECT id,org_id,revision,jsonb_build_object('title',title,'body',body,'versions',COALESCE(content->'versions','{}'),'hashtags',COALESCE(content->>'hashtags','')) FROM materials;

CREATE TABLE channel_layout_editions (
 org_id text NOT NULL, platform text NOT NULL,scope text NOT NULL,revision integer NOT NULL,
 layout text NOT NULL,tag text NOT NULL,saved_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(org_id,platform,scope,revision)
);
INSERT INTO channel_layout_editions(org_id,platform,scope,revision,layout,tag)
 SELECT org_id,platform,scope,revision,layout,tag FROM channel_templates;
CREATE FUNCTION capture_channel_layout() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO channel_layout_editions(org_id,platform,scope,revision,layout,tag)
 VALUES(NEW.org_id,NEW.platform,NEW.scope,NEW.revision,NEW.layout,NEW.tag);
 RETURN NEW;
END $$;
CREATE TRIGGER capture_channel_layout AFTER INSERT OR UPDATE ON channel_templates
 FOR EACH ROW EXECUTE FUNCTION capture_channel_layout();
