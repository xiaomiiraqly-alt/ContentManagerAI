-- Public addresses documented by the institution. A public URL is not API authorization.
-- Never replace an address selected by the operator.
UPDATE channels AS c SET url=v.url
FROM (VALUES ('telegram','https://t.me/minpriroda_kherson'),
             ('max','https://max.ru/id9500017665_gos'),
             ('vk','https://vk.com/ecology_kherson')) AS v(platform,url)
WHERE c.org_id='ministry' AND c.platform=v.platform AND c.url IS NULL AND c.revision=1;
