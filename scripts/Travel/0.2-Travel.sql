CREATE TABLE IF NOT EXISTS {{prefix}}trip (
	publisherId VARCHAR(31) /*!40100 CHARACTER SET binary*/ NOT NULL,
	streamName VARCHAR(255) /*!40100 CHARACTER SET binary*/ NOT NULL,
	route TEXT NULL,
	coordinates TEXT NULL /*!40100 COMMENT 'json of {userId: {latitude, longitude, heading}}'*/,
	PRIMARY KEY (publisherId, streamName)
) /*!40100 ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci*/;
