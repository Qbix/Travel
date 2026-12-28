<?php

/**
 * @module Travel
 */
class Travel_Exception_AlreadyRiding extends Q_Exception
{
}

Q_Exception::add('Travel_Exception_AlreadyRiding', 'You can\'t do that because {{how}}.');
