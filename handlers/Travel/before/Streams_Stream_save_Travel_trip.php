<?php

/**
 * A ride's title includes the venue name the client sent, and the driver may
 * edit it. Several screens show titles as HTML, so keep tags out of it.
 */
function Travel_before_Streams_Stream_save_Travel_trip($params)
{
	if (!isset($params['modifiedFields']['title'])) {
		return;
	}
	$title = str_replace(
		array('<', '>'), array("\xE2\x80\xB9", "\xE2\x80\xBA"),
		$params['modifiedFields']['title']
	);
	$params['stream']->title = $title;
	$params['modifiedFields']['title'] = $title;
}
