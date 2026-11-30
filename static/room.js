/* Stay detail page: gallery controls + progressive amenities reveal. */
(function () {
  'use strict';
  var root = document.getElementById('room');
  if (!root) return;
  var $ = function (selector, context) { return (context || document).querySelector(selector); };
  var $$ = function (selector, context) { return Array.prototype.slice.call((context || document).querySelectorAll(selector)); };

  var gallery = $('[data-gallery]');
  var images = $$('.rd-img', gallery);
  var current = 0;
  function showImage(index) {
    if (!images.length) return;
    current = (index + images.length) % images.length;
    images.forEach(function (image, i) { image.classList.toggle('on', i === current); });
  }
  $$('.rd-nav[data-dir]', gallery).forEach(function (button) {
    button.addEventListener('click', function (event) {
      event.stopPropagation();
      showImage(current + parseInt(button.getAttribute('data-dir'), 10));
    });
  });

  var amenities = $('#rdAmenities');
  var amenityAction = $('.rd-amen-action', amenities);
  if (amenities && amenityAction) {
    amenities.addEventListener('toggle', function () {
      amenityAction.textContent = amenities.open ? '· Show less' : '· Show all';
    });
  }
})();
