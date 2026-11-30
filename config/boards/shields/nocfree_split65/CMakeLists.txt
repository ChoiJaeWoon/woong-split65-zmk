zephyr_library_include_directories(${CMAKE_SOURCE_DIR}/include)
zephyr_library_include_directories(${CMAKE_CURRENT_LIST_DIR})

if(CONFIG_SHIELD_NOCFREE_SPLIT65_RIGHT OR CONFIG_SHIELD_NOCFREE_SPLIT65_DONGLE)
  zephyr_library_sources(ws2812_nrf_pwm.c)
endif()

if(WOONG_LED_DIAG_ONLY)
  zephyr_compile_definitions(WOONG_LED_DIAG_ONLY=1)
  zephyr_library_sources(woong_led_diag.c)
elseif(CONFIG_SHIELD_NOCFREE_SPLIT65_RIGHT)
  zephyr_library_sources(woong_right_studio.c)
endif()

if(CONFIG_SHIELD_NOCFREE_SPLIT65_DONGLE)
  function(_woong_prepend_dongle_sources)
    target_include_directories(app PRIVATE ${CMAKE_CURRENT_FUNCTION_LIST_DIR})
    get_target_property(_app_srcs app SOURCES)
    set_property(TARGET app PROPERTY SOURCES
      "${CMAKE_CURRENT_FUNCTION_LIST_DIR}/woong_dongle_studio.c;${_app_srcs}")
  endfunction()

  if(CMAKE_VERSION VERSION_GREATER_EQUAL "3.19")
    cmake_language(DEFER DIRECTORY ${CMAKE_SOURCE_DIR} CALL _woong_prepend_dongle_sources)
  else()
    zephyr_library_sources(woong_dongle_studio.c)
  endif()
endif()
