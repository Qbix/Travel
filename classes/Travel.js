"use strict";
/*jshint node:true */
/**
 * Travel plugin
 * @module Travel
 * @main Travel
 */
var Q = require('Q');

/**
 * Static methods for the Travel model
 * @class Travel
 * @static
 */
function Travel() { }
module.exports = Travel;

var Streams_Message = Q.require('Streams/Message');

/**
 * Text in the given language, with English for anything not translated yet
 */
function _text(language) {
	var result = {};
	['en', language || 'en'].forEach(function (l) {
		try {
			Q.extend(result, 10, Q.Text.get("Travel/content", { language: l }));
		} catch (e) {} // no file for this language
	});
	return result;
}

/**
 * Each of these message types can say what happened, for emails, SMS and push.
 * Templates call message.subject and message.sentence
 */
function _define(type, key) {
	function _params(avatar) {
		return {
			name: (avatar && avatar.displayName && avatar.displayName())
				|| this.getInstruction('driverName') || '',
			passenger: this.getInstruction('passengerName'),
			minutes: this.getInstruction('minutes'),
			title: this.getInstruction('tripTitle')
		};
	}
	function _key() {
		if (type !== 'Travel/trip/user/state') return key;
		return this.getInstruction('state') === 'canceled' ? 'LeftRide' : 'JoinedRide';
	}
	Streams_Message.define(type, function () {}, {
		subject: function (language, avatar) {
			return (_text(language).messages[_key.call(this) + 'Subject'] || '')
				.interpolate(_params.call(this, avatar));
		},
		sentence: function (language, avatar) {
			return (_text(language).messages[_key.call(this)] || '')
				.interpolate(_params.call(this, avatar));
		},
		linkText: function (language) {
			return _text(language).messages.ViewRide;
		}
	});
}

_define('Travel/trip/started', 'Started');
_define('Travel/trip/approaching', 'Approaching');
_define('Travel/trip/leaving', 'Leaving');
_define('Travel/trip/arriving', 'Arriving');
_define('Travel/trip/pickup', 'PickedUp');
_define('Travel/trip/completed', 'Completed');
_define('Travel/trip/discontinued', 'Discontinued');
_define('Travel/trip/user/state', 'JoinedRide');
_define('Travel/trip/request', 'Request');
_define('Travel/trip/accepted', 'Accepted');
_define('Travel/trip/declined', 'Declined');
_define('Travel/trip/withdrawn', 'Withdrawn');
_define('Travel/trip/removed', 'Removed');
