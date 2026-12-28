<?php

/**
 * @module Travel
 */
class Travel_Exception_Removed extends Q_Exception
{
}

Q_Exception::add('Travel_Exception_Removed', 'The driver removed you from this ride. You can still chat with them, and they can invite you back.');
