<?php
/**
 * Run every minute by cron, from an app's wrapper in its scripts/Travel folder.
 * Reminds drivers it's nearly time to leave.
 */
if (!defined('RUNNING_FROM_APP')) {
	die('This script should be called from an application' . PHP_EOL);
}
$count = Travel_Trip::remindLeaving();
if ($count) {
	echo date('c') . " sent $count leaving reminders" . PHP_EOL;
}
